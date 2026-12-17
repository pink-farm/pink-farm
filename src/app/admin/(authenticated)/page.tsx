import { prisma } from "@/lib/db";
import { DashboardOverview, SerializedOrder } from "./DashboardOverview";
import { logServerError } from "@/lib/server-log.mjs";
import { connection } from "next/server";

export const instant = false;

export default async function AdminDashboard() {
  await connection();
  let serializedOrders: SerializedOrder[] = [];
  let lowStockCount = 0;

  try {
    const [orders, products] = await Promise.all([
      prisma.order.findMany({
        orderBy: { createdAt: "desc" },
        include: { items: true },
      }),
      prisma.product.findMany({
        include: { variants: true },
      }),
    ]);

    serializedOrders = orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      adminOrderId: o.adminOrderId,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      totalAmount: o.totalAmount,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      createdAt: o.createdAt.toISOString(),
      items: o.items.map((item) => ({
        id: item.id,
        productName: item.productName || "Product",
        variantName: item.variantName,
        quantity: item.quantity,
      })),
    }));

    products.forEach((p) => {
      if (p.variants.length > 0) {
        lowStockCount += p.variants.filter((v) => v.stockQuantity <= p.lowStockThreshold).length;
      } else {
        if (p.stockQuantity <= p.lowStockThreshold) lowStockCount++;
      }
    });
  } catch (error) {
    logServerError("security.admin_dashboard.load_failed", error);
  }

  return (
    <DashboardOverview
      initialOrders={serializedOrders}
      lowStockCount={lowStockCount}
    />
  );
}
