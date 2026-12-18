import { logServerError } from "@/lib/server-log.mjs";
import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdminSession } from "@/lib/auth";
import { isSameOriginMutation, readBoundedJson } from "@/lib/request-security.mjs";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginMutation(request)) return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  if (!(await requireAdminSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
      return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
    }
    const parsed = await readBoundedJson(request, 4096);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) return NextResponse.json({ error: "Order status must be a JSON object." }, { status: 400 });
    const bodyObj = parsed.value as Record<string, unknown>;
    const status = typeof bodyObj.status === "string" ? bodyObj.status.trim() : "";

    if (!status) {
      return NextResponse.json({ error: "Status is required" }, { status: 400 });
    }

    const validStatuses = ["PENDING", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED", "PROCESSING", "OUT_FOR_DELIVERY"];
    const normalizedStatus = status.toUpperCase();

    if (!validStatuses.includes(normalizedStatus)) {
      return NextResponse.json(
        { error: `Invalid status. Must be one of: ${validStatuses.join(", ")}` },
        { status: 400 }
      );
    }

    const trackingNumber = typeof bodyObj.trackingNumber === "string"
      ? bodyObj.trackingNumber.trim()
      : bodyObj.trackingNumber === null
      ? null
      : undefined;

    const carrierName = typeof bodyObj.carrierName === "string"
      ? bodyObj.carrierName.trim()
      : bodyObj.carrierName === null
      ? null
      : undefined;

    const trackingUrl = typeof bodyObj.trackingUrl === "string"
      ? bodyObj.trackingUrl.trim()
      : bodyObj.trackingUrl === null
      ? null
      : undefined;

    let stockRestored = false;
    const updatedOrder = await prisma.$transaction(async (tx) => {
      const current = await tx.order.findUnique({ where: { id }, include: { items: true } });
      if (!current) throw new Error("ORDER_NOT_FOUND");
      if (current.fulfillmentStatus === "CANCELLED" && normalizedStatus !== "CANCELLED") throw new Error("ORDER_ALREADY_CANCELLED");
      if (normalizedStatus === "CANCELLED" && current.paymentStatus === "PAID") throw new Error("PAID_ORDER_CANCELLATION_REQUIRES_REFUND");
      if (normalizedStatus === "CANCELLED" && ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"].includes(current.fulfillmentStatus)) throw new Error("CANNOT_CANCEL");
      const changed = await tx.order.updateMany({ where: { id, fulfillmentStatus: current.fulfillmentStatus }, data: {
        fulfillmentStatus: normalizedStatus,
        ...(trackingNumber !== undefined ? { trackingNumber: trackingNumber || null } : {}),
        ...(carrierName !== undefined ? { carrierName: carrierName || null } : {}),
        ...(trackingUrl !== undefined ? { trackingUrl: trackingUrl || null } : {}),
      } });
      if (changed.count !== 1) throw new Error("ORDER_CHANGED");
      if (normalizedStatus === "CANCELLED" && current.fulfillmentStatus !== "CANCELLED") {
        if (current.couponCode) {
          await tx.coupon.updateMany({ where: { code: current.couponCode, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
        }
        for (const item of current.items) {
          if (item.productId && item.variantId) await tx.productVariant.updateMany({ where: { id: item.variantId }, data: { stockQuantity: { increment: item.quantity } } });
          else if (item.productId) await tx.product.updateMany({ where: { id: item.productId }, data: { stockQuantity: { increment: item.quantity } } });
        }
        stockRestored = true;
      }
      return tx.order.findUnique({ where: { id } });
    });

    if (stockRestored) {
      revalidateTag("store-products", { expire: 0 });
    }
    revalidatePath("/admin");
    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${id}/slip`);
    if (updatedOrder?.orderNumber) {
      revalidatePath(`/order/${updatedOrder.orderNumber}`);
      revalidatePath(`/order/${updatedOrder.orderNumber}/receipt`);
    }

    return NextResponse.json({ success: true, order: updatedOrder });
  } catch (error) {
    if (error instanceof Error && error.message === "ORDER_NOT_FOUND") return NextResponse.json({ error: "Order not found" }, { status: 404 });
    if (error instanceof Error && error.message === "CANNOT_CANCEL") return NextResponse.json({ error: "An order that has shipped cannot be cancelled here." }, { status: 409 });
    if (error instanceof Error && error.message === "PAID_ORDER_CANCELLATION_REQUIRES_REFUND") return NextResponse.json({ error: "This order is paid. Process its refund before cancelling it." }, { status: 409 });
    if (error instanceof Error && (error.message === "ORDER_ALREADY_CANCELLED" || error.message === "ORDER_CHANGED")) return NextResponse.json({ error: "The order has changed and this update could not be applied." }, { status: 409 });
    logServerError("security.admin/orders/id.status.failed", error);
    return NextResponse.json(
      { error: "Internal Server Error updating order status" },
      { status: 500 }
    );
  }
}
