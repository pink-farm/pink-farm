import { prisma } from "@/lib/db";
import crypto from "crypto";
import Razorpay from "razorpay";
import { logServerError } from "@/lib/server-log.mjs";
import { redirectToAppPath } from "@/lib/redirect";

function checkoutErrorRedirect(request: Request, message: string) {
  return redirectToAppPath(request, "/checkout?error=" + encodeURIComponent(message), 303);
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();

    // Check if Razorpay returned an error payload (e.g. user cancelled at bank portal)
    const errorCode = formData.get("error[code]")?.toString();
    const errorDescription = formData.get("error[description]")?.toString() || formData.get("error[reason]")?.toString();

    if (errorCode || errorDescription) {
      logServerError("security.razorpay.callback_payment_failed", {
        code: errorCode,
        description: errorDescription,
      });
      return checkoutErrorRedirect(request, errorDescription || "Payment was not completed. Please try again.");
    }

    const razorpay_payment_id = formData.get("razorpay_payment_id")?.toString();
    const razorpay_order_id = formData.get("razorpay_order_id")?.toString();
    const razorpay_signature = formData.get("razorpay_signature")?.toString();

    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      return checkoutErrorRedirect(request, "Payment details missing from provider.");
    }

    // Input format validation
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(razorpay_payment_id) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(razorpay_order_id) ||
      !/^[0-9a-fA-F]{64}$/.test(razorpay_signature)
    ) {
      return checkoutErrorRedirect(request, "Payment signature format is invalid.");
    }

    const secret = process.env.RAZORPAY_KEY_SECRET?.trim().replace(/^["']|["']$/g, "");
    const keyId = process.env.RAZORPAY_KEY_ID?.trim().replace(/^["']|["']$/g, "");
    if (!secret || !keyId) {
      logServerError("security.razorpay.callback_unconfigured", "Secret or Key ID missing");
      return checkoutErrorRedirect(request, "Payment service is temporarily unconfigured.");
    }

    // Verify cryptographic signature
    const shasum = crypto.createHmac("sha256", secret);
    shasum.update(`${razorpay_order_id}|${razorpay_payment_id}`);
    const digest = shasum.digest("hex");

    const expected = Buffer.from(digest, "hex");
    const supplied = Buffer.from(String(razorpay_signature || ""), "hex");
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
      logServerError("security.razorpay.callback_signature_mismatch", { razorpay_order_id, razorpay_payment_id });
      return checkoutErrorRedirect(request, "Payment verification signature mismatch.");
    }

    // Locate the matching order in DB
    const existingOrder = await prisma.order.findFirst({
      where: { gatewayOrderId: razorpay_order_id, paymentMethod: "RAZORPAY" },
    });

    if (!existingOrder) {
      logServerError("security.razorpay.callback_order_not_found", { razorpay_order_id });
      return checkoutErrorRedirect(request, "Order not found for completed payment.");
    }

    // Double-check capture status with Razorpay
    let isCapturedOrPaid = existingOrder.paymentStatus === "PAID";
    try {
      const razorpay = new Razorpay({ key_id: keyId, key_secret: secret });
      const payment = await razorpay.payments.fetch(razorpay_payment_id);
      if (
        payment.order_id !== razorpay_order_id ||
        payment.amount !== existingOrder.totalAmount ||
        payment.currency !== "INR"
      ) {
        logServerError("security.razorpay.callback_payment_mismatch", { razorpay_order_id, razorpay_payment_id });
        return checkoutErrorRedirect(request, "Payment details do not match this order.");
      }

      if (payment.status === "failed" || payment.status === "refunded") {
        logServerError("security.razorpay.callback_payment_not_captured", {
          razorpay_order_id,
          status: payment.status,
        });
        return checkoutErrorRedirect(request, "Payment was not completed. Please try again.");
      }

      if (payment.status === "captured") {
        await prisma.order.updateMany({
          where: {
            id: existingOrder.id,
            gatewayOrderId: razorpay_order_id,
            paymentMethod: "RAZORPAY",
            paymentStatus: "PENDING",
          },
          data: {
            paymentStatus: "PAID",
            gatewayPaymentId: razorpay_payment_id,
          },
        });
        isCapturedOrPaid = true;
      }
    } catch (fetchErr) {
      logServerError("security.razorpay.callback_fetch_warning", fetchErr);
      // Fallback: Signature was cryptographically verified against our Razorpay order
      await prisma.order.updateMany({
        where: {
          id: existingOrder.id,
          gatewayOrderId: razorpay_order_id,
          paymentMethod: "RAZORPAY",
          paymentStatus: "PENDING",
        },
        data: {
          paymentStatus: "PAID",
          gatewayPaymentId: razorpay_payment_id,
        },
      });
      isCapturedOrPaid = true;
    }

    // Smoothly redirect user to their order confirmation page
    const orderPath = isCapturedOrPaid
      ? `/order/${existingOrder.orderNumber}?payment=success`
      : `/order/${existingOrder.orderNumber}`;
    return redirectToAppPath(request, orderPath, 303);
  } catch (error: unknown) {
    logServerError("security.razorpay.callback_exception", error);
    return checkoutErrorRedirect(request, "An error occurred while confirming your payment.");
  }
}
