import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/db";
import { logServerError } from "@/lib/server-log.mjs";
import { verifyRazorpayWebhookSignature } from "@/lib/razorpay-webhook.mjs";
import { reconcilePendingRazorpayOrder } from "@/lib/pending-orders";

const MAX_WEBHOOK_BYTES = 1_000_000;

type RazorpayCapturedEvent = {
  event?: unknown;
  payload?: {
    payment?: { entity?: { id?: unknown; order_id?: unknown; amount?: unknown; currency?: unknown; status?: unknown } };
  };
};

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim().replace(/^["']|["']$/g, "");
  if (!secret) return NextResponse.json({ error: "Webhook is not configured." }, { status: 503 });

  let rawBody: string;
  try {
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_WEBHOOK_BYTES)) {
      return NextResponse.json({ error: "Webhook body is too large or invalid." }, { status: 413 });
    }
    if (!request.body) return NextResponse.json({ error: "Webhook body is required." }, { status: 400 });
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_WEBHOOK_BYTES) {
          await reader.cancel();
          return NextResponse.json({ error: "Webhook body is too large." }, { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return NextResponse.json({ error: "Invalid webhook body." }, { status: 400 });
  }

  const signature = request.headers.get("x-razorpay-signature");
  if (!verifyRazorpayWebhookSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
  }

  let event: RazorpayCapturedEvent;
  try {
    event = JSON.parse(rawBody) as RazorpayCapturedEvent;
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  // Handle payment.captured and payment.failed webhook notifications.
  if (event.event === "payment.failed") {
    const failedPayment = event.payload?.payment?.entity;
    if (failedPayment && typeof failedPayment.order_id === "string" && /^order_[A-Za-z0-9]+$/.test(failedPayment.order_id)) {
      try {
        const order = await prisma.order.findFirst({
          where: { gatewayOrderId: failedPayment.order_id },
          select: { id: true, paymentMethod: true, paymentStatus: true, fulfillmentStatus: true, gatewayOrderId: true, totalAmount: true, createdAt: true },
        });
        if (order && order.paymentStatus === "PENDING") {
          await reconcilePendingRazorpayOrder(order, { cancelIfFailed: true });
        }
      } catch (error) {
        logServerError("security.razorpay_webhook.failed_event_error", error);
      }
    }
    return NextResponse.json({ received: true });
  }

  if (event.event !== "payment.captured") return NextResponse.json({ received: true });

  const payment = event.payload?.payment?.entity;
  if (
    !payment ||
    typeof payment.id !== "string" || !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
    typeof payment.order_id !== "string" || !/^order_[A-Za-z0-9]+$/.test(payment.order_id) ||
    typeof payment.amount !== "number" || !Number.isSafeInteger(payment.amount) ||
    payment.currency !== "INR" ||
    payment.status !== "captured"
  ) {
    return NextResponse.json({ error: "Invalid captured payment details." }, { status: 400 });
  }

  const paymentId = payment.id;
  const paymentOrderId = payment.order_id;
  const paymentAmount = payment.amount;

  try {
    const order = await prisma.order.findFirst({
      where: { gatewayOrderId: paymentOrderId },
      include: { items: true },
    });
    if (!order || order.paymentMethod !== "RAZORPAY" || order.totalAmount !== paymentAmount) {
      return NextResponse.json({ error: "Payment does not match an order." }, { status: 400 });
    }

    if (order.paymentStatus === "PAID") {
      return order.gatewayPaymentId === paymentId
        ? NextResponse.json({ received: true, alreadyProcessed: true })
        : NextResponse.json({ error: "Order was paid by a different payment." }, { status: 409 });
    }
    if (order.paymentStatus !== "PENDING" && order.paymentStatus !== "FAILED") {
      return NextResponse.json({ error: "Captured payment requires order reconciliation." }, { status: 409 });
    }

    const wasCancelled = order.paymentStatus === "FAILED" || order.fulfillmentStatus === "CANCELLED";
    const changed = await prisma.$transaction(async (tx) => {
      const result = await tx.order.updateMany({
        where: {
          id: order.id,
          gatewayOrderId: paymentOrderId,
          paymentStatus: { in: ["PENDING", "FAILED"] },
          totalAmount: paymentAmount,
        },
        data: {
          paymentStatus: "PAID",
          gatewayPaymentId: paymentId,
          ...(wasCancelled ? { fulfillmentStatus: "PENDING" } : {}),
        },
      });
      if (result.count !== 1) return false;
      if (wasCancelled) {
        if (order.couponCode) {
          await tx.coupon.updateMany({ where: { code: order.couponCode }, data: { usedCount: { increment: 1 } } });
        }
        for (const item of order.items) {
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

    if (wasCancelled && changed) {
      revalidateTag("store-products", { expire: 0 });
    }
    if (changed) return NextResponse.json({ received: true });

    // A concurrent callback or webhook may have completed this exact payment.
    const latest = await prisma.order.findUnique({ where: { id: order.id } });
    if (latest?.paymentStatus === "PAID" && latest.gatewayPaymentId === paymentId) {
      return NextResponse.json({ received: true, alreadyProcessed: true });
    }
    return NextResponse.json({ error: "Payment status changed before confirmation." }, { status: 409 });
  } catch (error) {
    logServerError("security.razorpay_webhook.failed", error);
    return NextResponse.json({ error: "Webhook could not be processed." }, { status: 503 });
  }
}
