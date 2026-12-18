import { prisma } from "@/lib/db";
import crypto from "crypto";
import Razorpay from "razorpay";
import { revalidateTag } from "next/cache";
import { logServerError } from "@/lib/server-log.mjs";
import { redirectToAppPath } from "@/lib/redirect";
import { cancelPendingOrderAndRestoreInventory, reconcilePendingRazorpayOrder } from "@/lib/pending-orders";

function checkoutErrorRedirect(request: Request, message: string) {
  return redirectToAppPath(request, "/checkout?error=" + encodeURIComponent(message), 303);
}

function extractErrorOrderId(formData: FormData): string | null {
  const direct = formData.get("razorpay_order_id")?.toString();
  if (direct && /^order_[A-Za-z0-9]+$/.test(direct)) return direct;
  const rawMetadata = formData.get("error[metadata]")?.toString();
  if (rawMetadata) {
    try {
      const parsed = JSON.parse(rawMetadata) as { order_id?: unknown };
      if (typeof parsed.order_id === "string" && /^order_[A-Za-z0-9]+$/.test(parsed.order_id)) {
        return parsed.order_id;
      }
    } catch {
      // Ignore malformed error metadata
    }
  }
  return null;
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
      const failedOrderId = extractErrorOrderId(formData);
      if (failedOrderId) {
        const failedOrder = await prisma.order.findFirst({
          where: { gatewayOrderId: failedOrderId, paymentMethod: "RAZORPAY", paymentStatus: "PENDING" },
          select: { id: true, paymentMethod: true, paymentStatus: true, fulfillmentStatus: true, gatewayOrderId: true, totalAmount: true, createdAt: true },
        });
        if (failedOrder) {
          await reconcilePendingRazorpayOrder(failedOrder, { cancelIfFailed: true });
        }
      }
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
      include: { items: true },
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
        if (payment.status === "failed" && existingOrder.paymentStatus === "PENDING") {
          await cancelPendingOrderAndRestoreInventory(existingOrder.id, razorpay_order_id);
        }
        return checkoutErrorRedirect(request, "Payment was not completed. Please try again.");
      }

      if (payment.status === "captured") {
        const wasCancelled = existingOrder.fulfillmentStatus === "CANCELLED" || existingOrder.paymentStatus === "FAILED";
        const updated = await prisma.$transaction(async (tx) => {
          const res = await tx.order.updateMany({
            where: {
              id: existingOrder.id,
              gatewayOrderId: razorpay_order_id,
              paymentMethod: "RAZORPAY",
              paymentStatus: { in: ["PENDING", "FAILED"] },
            },
            data: {
              paymentStatus: "PAID",
              gatewayPaymentId: razorpay_payment_id,
              ...(wasCancelled ? { fulfillmentStatus: "PENDING" } : {}),
            },
          });
          if (res.count !== 1) return false;
          if (wasCancelled) {
            if (existingOrder.couponCode) {
              await tx.coupon.updateMany({ where: { code: existingOrder.couponCode }, data: { usedCount: { increment: 1 } } });
            }
            for (const item of existingOrder.items) {
              if (item.productId && item.variantId) {
                await tx.productVariant.updateMany({
                  where: { id: item.variantId, stockQuantity: { gte: item.quantity } },
                  data: { stockQuantity: { decrement: item.quantity } },
                });
              } else if (item.productId) {
                await tx.product.updateMany({
                  where: { id: item.productId, stockQuantity: { gte: item.quantity } },
                  data: { stockQuantity: { decrement: item.quantity } },
                });
              }
            }
          }
          return true;
        });
        if (wasCancelled && updated) {
          revalidateTag("store-products", { expire: 0 });
        }
        isCapturedOrPaid = true;
      } else if (existingOrder.fulfillmentStatus === "CANCELLED") {
        return checkoutErrorRedirect(request, "This order has been cancelled.");
      }
    } catch (fetchErr) {
      // Do not mark PAID without confirming capture from Razorpay; the order page
      // displays "Payment Pending" and the webhook reconciles capture safely.
      logServerError("security.razorpay.callback_fetch_warning", fetchErr);
      if (existingOrder.fulfillmentStatus === "CANCELLED") {
        return checkoutErrorRedirect(request, "This order has been cancelled.");
      }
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
