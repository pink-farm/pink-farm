import Razorpay from "razorpay";
import { revalidateTag } from "next/cache";
import { prisma } from "@/lib/db";
import { logServerError } from "@/lib/server-log.mjs";

export const PENDING_ORDER_TTL_MS = 30 * 60 * 1000;

function getRazorpayClient() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim().replace(/^["']|["']$/g, "");
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim().replace(/^["']|["']$/g, "");
  if (!keyId || !keySecret) return null;
  return new Razorpay({ key_id: keyId, key_secret: keySecret });
}

export async function cancelPendingOrderAndRestoreInventory(orderId: string, gatewayOrderId?: string | null) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  });
  if (!order || order.paymentMethod !== "RAZORPAY" || order.paymentStatus !== "PENDING" || order.fulfillmentStatus !== "PENDING") {
    return false;
  }
  if (gatewayOrderId && order.gatewayOrderId !== gatewayOrderId) {
    return false;
  }

  let cancelled = false;
  await prisma.$transaction(async (tx) => {
    const changed = await tx.order.updateMany({
      where: {
        id: order.id,
        ...(gatewayOrderId ? { gatewayOrderId } : {}),
        paymentStatus: "PENDING",
        fulfillmentStatus: "PENDING",
      },
      data: { paymentStatus: "FAILED", fulfillmentStatus: "CANCELLED" },
    });
    if (changed.count !== 1) return;
    cancelled = true;
    if (order.couponCode) {
      await tx.coupon.updateMany({
        where: { code: order.couponCode, usedCount: { gt: 0 } },
        data: { usedCount: { decrement: 1 } },
      });
    }
    for (const item of order.items) {
      if (item.productId && item.variantId) {
        await tx.productVariant.updateMany({
          where: { id: item.variantId },
          data: { stockQuantity: { increment: item.quantity } },
        });
      } else if (item.productId) {
        await tx.product.updateMany({
          where: { id: item.productId },
          data: { stockQuantity: { increment: item.quantity } },
        });
      }
    }
  });

  if (cancelled) {
    try {
      revalidateTag("store-products", { expire: 0 });
    } catch {
      // Ignore outside request context
    }
  }
  return cancelled;
}

export async function reconcilePendingRazorpayOrder(
  order: {
    id: string;
    paymentMethod: string;
    paymentStatus: string;
    fulfillmentStatus: string;
    gatewayOrderId: string | null;
    totalAmount: number;
    createdAt: Date;
  },
  options: { cancelIfFailed?: boolean; cancelIfExpired?: boolean } = {},
): Promise<"PAID" | "CANCELLED" | "PENDING"> {
  if (order.paymentStatus === "PAID") return "PAID";
  if (order.fulfillmentStatus === "CANCELLED" || order.paymentStatus === "FAILED") return "CANCELLED";
  if (order.paymentMethod !== "RAZORPAY" || !order.gatewayOrderId) return "PENDING";

  const razorpay = getRazorpayClient();
  if (!razorpay) return "PENDING";

  try {
    const payments = await razorpay.orders.fetchPayments(order.gatewayOrderId);
    const items = payments.items || [];
    const captured = items.find(
      (p) => p.status === "captured" && p.amount === order.totalAmount && p.currency === "INR",
    );
    if (captured) {
      const updated = await prisma.order.updateMany({
        where: {
          id: order.id,
          gatewayOrderId: order.gatewayOrderId,
          paymentMethod: "RAZORPAY",
          paymentStatus: "PENDING",
          fulfillmentStatus: { not: "CANCELLED" },
        },
        data: {
          paymentStatus: "PAID",
          gatewayPaymentId: captured.id,
        },
      });
      if (updated.count === 1) return "PAID";
      const latest = await prisma.order.findUnique({ where: { id: order.id }, select: { paymentStatus: true } });
      return latest?.paymentStatus === "PAID" ? "PAID" : "PENDING";
    }

    const hasActiveOrPendingPayment = items.some((p) => p.status !== "failed");
    const isExpired = order.createdAt.getTime() <= Date.now() - PENDING_ORDER_TTL_MS;

    if (!hasActiveOrPendingPayment && ((options.cancelIfFailed && items.length > 0) || (options.cancelIfExpired && isExpired))) {
      const cancelled = await cancelPendingOrderAndRestoreInventory(order.id, order.gatewayOrderId);
      if (cancelled) return "CANCELLED";
    }
  } catch (error) {
    logServerError("security.razorpay.reconcile_failed", error);
  }
  return "PENDING";
}

export async function releaseExpiredPendingOrders(limit = 10) {
  try {
    const cutoff = new Date(Date.now() - PENDING_ORDER_TTL_MS);
    const staleOrders = await prisma.order.findMany({
      where: {
        paymentMethod: "RAZORPAY",
        paymentStatus: "PENDING",
        fulfillmentStatus: "PENDING",
        createdAt: { lte: cutoff },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: {
        id: true,
        paymentMethod: true,
        paymentStatus: true,
        fulfillmentStatus: true,
        gatewayOrderId: true,
        totalAmount: true,
        createdAt: true,
      },
    });
    for (const stale of staleOrders) {
      await reconcilePendingRazorpayOrder(stale, { cancelIfExpired: true, cancelIfFailed: true });
    }
  } catch (error) {
    logServerError("security.checkout.release_expired_pending_failed", error);
  }
}
