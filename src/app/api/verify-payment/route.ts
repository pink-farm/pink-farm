import { logServerError } from "@/lib/server-log.mjs";
import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/db";
import crypto from "crypto";
import Razorpay from "razorpay";
import { isSameOriginMutation, readBoundedJson } from "@/lib/request-security.mjs";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  try {
    const parsed = await readBoundedJson(request, 4096);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) return NextResponse.json({ error: "Payment details must be a JSON object." }, { status: 400 });
    const { orderId, razorpay_payment_id, razorpay_order_id, razorpay_signature } = parsed.value as Record<string, unknown>;
    if (typeof orderId !== "string" || !/^[0-9a-fA-F]{24}$/.test(orderId) || typeof razorpay_payment_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(razorpay_payment_id) || typeof razorpay_order_id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(razorpay_order_id) || typeof razorpay_signature !== "string" || !/^[0-9a-fA-F]{64}$/.test(razorpay_signature)) {
      return NextResponse.json({ error: "Payment details are invalid." }, { status: 400 });
    }

    const secret = process.env.RAZORPAY_KEY_SECRET?.trim().replace(/^["']|["']$/g, "");
    const keyId = process.env.RAZORPAY_KEY_ID?.trim().replace(/^["']|["']$/g, "");
    if (!secret || !keyId) {
      return NextResponse.json({ error: "Payment service is not configured." }, { status: 503 });
    }

    const shasum = crypto.createHmac("sha256", secret);
    shasum.update(`${razorpay_order_id}|${razorpay_payment_id}`);
    const digest = shasum.digest("hex");

    const expected = Buffer.from(digest, "hex");
    const supplied = Buffer.from(String(razorpay_signature || ""), "hex");
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
      return NextResponse.json({ error: "Invalid payment signature" }, { status: 400 });
    }

    const existingOrder = await prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!existingOrder || existingOrder.gatewayOrderId !== razorpay_order_id || existingOrder.paymentMethod !== "RAZORPAY") {
      return NextResponse.json({ error: "Payment does not match a valid order." }, { status: 400 });
    }

    // Idempotent success if webhook or callback already marked this exact payment as PAID.
    if (existingOrder.paymentStatus === "PAID") {
      if (existingOrder.gatewayPaymentId === razorpay_payment_id) {
        return NextResponse.json({ success: true, alreadyConfirmed: true });
      }
      return NextResponse.json({ error: "Order was already paid by another payment." }, { status: 409 });
    }

    const razorpay = new Razorpay({ key_id: keyId, key_secret: secret });
    const payment = await razorpay.payments.fetch(razorpay_payment_id);
    if (
      payment.order_id !== razorpay_order_id ||
      payment.amount !== existingOrder.totalAmount ||
      payment.currency !== "INR"
    ) {
      return NextResponse.json({ error: "Payment details do not match this order." }, { status: 400 });
    }

    if (payment.status === "authorized") {
      return NextResponse.json({ success: false, pending: true, message: "Payment is awaiting capture confirmation." }, { status: 202 });
    }
    if (payment.status !== "captured") {
      return NextResponse.json({ error: "Razorpay has not confirmed this payment yet." }, { status: 400 });
    }

    // Update Order to PAID (also recover if premature modal dismiss marked it CANCELLED)
    const wasCancelled = existingOrder.fulfillmentStatus === "CANCELLED" || existingOrder.paymentStatus === "FAILED";
    const confirmed = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({
        where: { id: orderId, gatewayOrderId: razorpay_order_id, paymentMethod: "RAZORPAY", paymentStatus: { in: ["PENDING", "FAILED"] } },
        data: {
          paymentStatus: "PAID",
          gatewayPaymentId: razorpay_payment_id,
          ...(wasCancelled ? { fulfillmentStatus: "PENDING" } : {}),
        },
      });
      if (result.count !== 1) return false;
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
    if (wasCancelled && confirmed) {
      revalidateTag("store-products", { expire: 0 });
    }
    if (!confirmed) {
      const latest = await prisma.order.findUnique({ where: { id: orderId }, select: { paymentStatus: true, gatewayPaymentId: true } });
      if (latest?.paymentStatus === "PAID" && latest.gatewayPaymentId === razorpay_payment_id) {
        return NextResponse.json({ success: true, alreadyConfirmed: true });
      }
      return NextResponse.json({ error: "Payment has already been confirmed or the order changed." }, { status: 409 });
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    logServerError("security.verify-payment.failed", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
