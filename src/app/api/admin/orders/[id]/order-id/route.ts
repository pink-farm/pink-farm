import { logServerError } from "@/lib/server-log.mjs";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAdminSession } from "@/lib/auth";
import { isSameOriginMutation, readBoundedJson } from "@/lib/request-security.mjs";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  if (!(await requireAdminSession())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
      return NextResponse.json({ error: "Invalid order ID." }, { status: 400 });
    }
    const parsed = await readBoundedJson(request, 2048);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }
    if (!parsed.value || typeof parsed.value !== "object" || Array.isArray(parsed.value)) {
      return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
    }

    const bodyObj = parsed.value as Record<string, unknown>;
    const rawOrderId = typeof bodyObj.adminOrderId === "string" ? bodyObj.adminOrderId.trim() : "";

    if (!rawOrderId) {
      return NextResponse.json({ error: "Order ID is required." }, { status: 400 });
    }
    if (rawOrderId.length > 100) {
      return NextResponse.json({ error: "Order ID must be 100 characters or fewer." }, { status: 400 });
    }

    const existing = await prisma.order.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    const duplicate = await prisma.order.findFirst({
      where: { adminOrderId: rawOrderId, id: { not: id } },
      select: { id: true },
    });
    if (duplicate) {
      return NextResponse.json({ error: "This Order ID is already assigned to another order." }, { status: 409 });
    }

    const updatedOrder = await prisma.order.update({
      where: { id },
      data: { adminOrderId: rawOrderId },
    });

    revalidatePath("/admin");
    revalidatePath("/admin/orders");
    revalidatePath(`/admin/orders/${id}/slip`);
    revalidatePath(`/order/${updatedOrder.orderNumber}`);
    revalidatePath(`/order/${updatedOrder.orderNumber}/receipt`);

    return NextResponse.json({ success: true, order: updatedOrder });
  } catch (error) {
    logServerError("security.admin/orders/id.order_id.failed", error);
    return NextResponse.json(
      { error: "Internal Server Error updating order ID" },
      { status: 500 }
    );
  }
}
