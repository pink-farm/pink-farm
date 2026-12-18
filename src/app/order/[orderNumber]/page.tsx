import { prisma } from "@/lib/db";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { ReceiptAction } from "@/components/orders/ReceiptAction";
import { CheckCircle2, Clock, Truck, ExternalLink, AlertCircle, XCircle } from "lucide-react";
import { CuteAnimatedGiftIcon } from "@/components/checkout/CuteSurpriseGift";
import { getCustomerSession } from "@/lib/auth";
import { canAccessOrderReference } from "@/lib/session-policy.mjs";
import { resolveTrackingUrl } from "@/lib/tracking";
import type { Prisma } from "@prisma/client";
import { logServerError } from "@/lib/server-log.mjs";
import { OrderSuccessEffect } from "@/components/checkout/OrderSuccessEffect";
import { reconcilePendingRazorpayOrder } from "@/lib/pending-orders";
export const instant = false;

export default async function OrderPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const { orderNumber } = await params;
  
  let order: Prisma.OrderGetPayload<{ include: { items: { include: { product: true } } } }> | null = null;
  try {
    order = await prisma.order.findUnique({
      where: { orderNumber: orderNumber },
      include: { items: { include: { product: true } } },
    });
  } catch (error) {
    logServerError("security.customer_order.load_failed", error);
  }

  if (!order) {
    notFound();
  }
  const customerSession = await getCustomerSession();
  if (!canAccessOrderReference(orderNumber, customerSession?.userId, order.customerId)) notFound();

  if (order.paymentStatus === "PENDING" && order.paymentMethod === "RAZORPAY" && order.gatewayOrderId) {
    const reconciled = await reconcilePendingRazorpayOrder(order, { cancelIfFailed: true, cancelIfExpired: true });
    if (reconciled !== "PENDING") {
      const refreshed = await prisma.order.findUnique({
        where: { orderNumber },
        include: { items: { include: { product: true } } },
      });
      if (refreshed) order = refreshed;
    }
  }

  const isSuccess = order.paymentStatus === "PAID";
  const isCancelled = order.fulfillmentStatus === "CANCELLED";
  const isFailed = order.paymentStatus === "FAILED";
  const isRefunded = order.paymentStatus === "REFUNDED";

  return (
    <div className="container mx-auto px-4 py-8 md:py-16 max-w-3xl min-w-0 w-full pb-24 sm:pb-16">
      <OrderSuccessEffect isPaid={isSuccess} />
      <div className="bg-white p-6 sm:p-8 md:p-12 rounded-3xl shadow-sm border border-brand-green-light/10 text-center mb-8 min-w-0">
        {isSuccess ? (
          <div className="flex flex-col items-center">
            <div className="relative mb-6">
              <div className="absolute inset-0 bg-brand-green/20 rounded-full animate-ping"></div>
              <CheckCircle2 className="relative w-20 h-20 sm:w-24 sm:h-24 text-brand-green bg-white rounded-full" />
            </div>
            <h1 className="font-serif text-3xl sm:text-4xl md:text-5xl text-brand-green mb-4">Get Ready for Some Goodness!</h1>
            <p className="text-lg sm:text-xl text-brand-green font-medium mb-2">We are so grateful for your order, {order.customerName}.</p>
            <p className="text-brand-charcoal/80 text-base sm:text-lg max-w-lg mb-8 leading-relaxed">
              Your order has been successfully placed, and Pink Farm&apos;s team is already getting it ready with love and care. We can&apos;t wait for you to experience it.
            </p>
            
            <div className="w-full bg-brand-pink/20 rounded-2xl p-5 sm:p-6 border border-brand-pink mt-2">
              <p className="text-brand-green font-serif text-base sm:text-lg mb-4">While you wait for your goodness to arrive...</p>
              <div className="flex flex-col sm:flex-row justify-center gap-3 sm:gap-4">
                <a 
                  href="https://instagram.com/pinkfarm.in" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="group flex items-center justify-center gap-3 bg-gradient-to-tr from-[#f09433] via-[#e6683c] to-[#bc1888] text-white px-5 sm:px-6 py-3 rounded-full font-bold text-sm sm:text-base shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-300"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 group-hover:scale-110 transition-transform"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z"/></svg>
                  Join our Instagram Family
                </a>
                
                <a 
                  href="https://www.youtube.com/@pinkfarm.official" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="group flex items-center justify-center gap-3 bg-[#FF0000] text-white px-5 sm:px-6 py-3 rounded-full font-bold text-sm sm:text-base shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-300"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 group-hover:scale-110 transition-transform"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>
                  Watch our Recipes
                </a>
              </div>
            </div>
          </div>
        ) : isRefunded ? (
          <div className="flex flex-col items-center">
             <AlertCircle className="w-20 h-20 text-purple-600 mb-6" />
             <h1 className="font-serif text-3xl md:text-4xl text-brand-green mb-4">Order Refunded</h1>
             <p className="text-lg opacity-80 mb-2">Your payment for this order has been refunded.</p>
             <p className="opacity-70">Please allow 5–7 business days for the refund to reflect in your account.</p>
          </div>
        ) : isCancelled || isFailed ? (
          <div className="flex flex-col items-center">
             <XCircle className="w-20 h-20 text-red-500 mb-6" />
             <h1 className="font-serif text-3xl md:text-4xl text-brand-green mb-4">{isCancelled ? "Order Cancelled" : "Payment Failed"}</h1>
             <p className="text-lg opacity-80 mb-2">
               {isCancelled ? "This order was cancelled and will not be dispatched." : "Your payment was not completed for this order."}
             </p>
             <p className="opacity-70">If any amount was debited, it will be automatically refunded by your bank.</p>
          </div>
        ) : (
          <div className="flex flex-col items-center">
             <Clock className="w-20 h-20 text-yellow-500 mb-6" />
             <h1 className="font-serif text-3xl md:text-4xl text-brand-green mb-4">Payment Pending</h1>
             <p className="text-lg opacity-80 mb-2">We are waiting for your payment to be confirmed.</p>
             <p className="opacity-70">If your money was deducted, please wait a few minutes and refresh.</p>
          </div>
        )}
      </div>

      {isSuccess && (
        <div className="bg-yellow-50 rounded-2xl p-5 sm:p-6 border border-yellow-200 mb-8 flex flex-col md:flex-row items-center gap-4 sm:gap-6 text-left min-w-0">
          <div className="w-14 h-14 sm:w-16 sm:h-16 bg-yellow-100 rounded-full flex items-center justify-center flex-shrink-0">
            <span className="text-2xl">📹</span>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-serif text-lg sm:text-xl text-brand-green mb-1.5">A tiny request from us!</h3>
            <p className="text-brand-charcoal/80 text-xs sm:text-sm leading-relaxed">
              To ensure full transparency and help us serve you better, please make a small, uncut unboxing video when you receive your package. This helps us quickly resolve any issues in the rare case of transit damage.
            </p>
          </div>
        </div>
      )}

      <div className="bg-brand-cream rounded-3xl p-5 sm:p-8 md:p-12 border border-brand-green-light/10 mb-8 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 sm:mb-8 border-b border-brand-green-light/20 pb-5 sm:pb-6 min-w-0">
          <div className="min-w-0 flex-1">
            <h2 className="font-bold text-brand-green text-lg sm:text-xl break-all">
              {order.adminOrderId?.trim() ? `Order #${order.adminOrderId.trim()}` : "Order ID: Pending Assignment"}
            </h2>
            {!order.adminOrderId?.trim() && (
              <p className="text-xs text-amber-700 font-medium mt-0.5">
                Your official Order ID will appear here once assigned by our team.
              </p>
            )}
            <p className="text-xs sm:text-sm opacity-70 mt-1">{new Date(order.createdAt).toLocaleDateString()}</p>
          </div>
          <div className="sm:text-right shrink-0">
            <span className={`inline-block px-3 py-1 rounded-full text-xs font-bold ${
              order.paymentStatus === 'PAID' ? 'bg-green-100 text-green-800' : 
              order.paymentStatus === 'FAILED' ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-800'
            }`}>
              {order.paymentMethod === "RAZORPAY" ? `RAZORPAY · ${order.paymentStatus}` : order.paymentStatus}
            </span>
            <p className="text-xs sm:text-sm opacity-70 mt-1.5 sm:mt-2 font-medium">Status: {order.fulfillmentStatus === "PROCESSING" ? "PENDING" : order.fulfillmentStatus}</p>
          </div>
        </div>

        {/* Courier & AWB Tracking Info if Shipped or Tracking Present */}
        {order.trackingNumber && (
          <div className="mb-6 p-4 rounded-2xl border border-purple-200/90 bg-gradient-to-r from-purple-50/80 via-pink-50/40 to-purple-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 shadow-2xs">
                <Truck size={20} />
              </div>
              <div>
                <div className="text-sm font-bold text-gray-900 flex items-center gap-2 flex-wrap">
                  <span>Courier: {order.carrierName || "Express Courier"}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-purple-200/90 text-purple-900 px-2 py-0.5 rounded-full">
                    {order.fulfillmentStatus === "PROCESSING" ? "PENDING" : order.fulfillmentStatus}
                  </span>
                </div>
                <div className="text-xs text-brand-charcoal/80 mt-1 flex items-center gap-1.5 flex-wrap">
                  <span>AWB Tracking No:</span>
                  <a
                    href={resolveTrackingUrl(order.carrierName, order.trackingNumber, order.trackingUrl) || "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono font-bold text-purple-800 hover:text-purple-950 underline underline-offset-2 inline-flex items-center gap-1"
                    title="Click AWB number to track order"
                  >
                    <span>{order.trackingNumber}</span>
                    <ExternalLink size={11} />
                  </a>
                </div>
              </div>
            </div>

            <a
              href={resolveTrackingUrl(order.carrierName, order.trackingNumber, order.trackingUrl) || "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-xs hover:shadow transition-all shrink-0 cursor-pointer"
              title="Click to track your parcel on courier website"
            >
              <span>Track Parcel Live</span>
              <ExternalLink size={12} />
            </a>
          </div>
        )}

        <div className="space-y-4 mb-8">
          {order.items.map((item) => (
            <div key={item.id} className="flex justify-between items-center gap-3 min-w-0">
              <div className="flex gap-3 sm:gap-4 items-center min-w-0 flex-1">
                <span className="font-bold text-xs sm:text-sm shrink-0">{item.quantity}x</span>
                <div className="min-w-0 flex-1">
                   {item.product ? (
                     <Link href={`/products/${item.product.slug}`} className="font-medium text-brand-green hover:underline text-sm sm:text-base truncate block">{item.product.name}</Link>
                   ) : (
                     <span className="font-medium text-brand-green text-sm sm:text-base truncate block">{item.productName || "Product"}</span>
                   )}
                   {item.variantName && <p className="text-xs opacity-70 truncate">{item.variantName}</p>}
                </div>
              </div>
              <span className="font-medium shrink-0 text-sm sm:text-base">₹{(item.subtotal / 100).toFixed(2)}</span>
            </div>
          ))}

          {/* Surprise Gift Entry */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-gradient-to-r from-pink-50/90 via-rose-50/50 to-amber-50/60 p-3 rounded-2xl border border-pink-200/80 min-w-0">
            <div className="flex gap-2.5 sm:gap-3 items-center min-w-0 flex-1">
              <span className="font-bold text-xs bg-rose-600 text-white px-2 py-0.5 rounded-md shadow-xs shrink-0">1x</span>
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div className="bg-white p-0.5 rounded-xl border border-pink-200 shadow-xs shrink-0">
                  <CuteAnimatedGiftIcon size="sm" interactive={false} />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-brand-green text-xs sm:text-sm flex items-center gap-1.5 font-bold flex-wrap">
                    Surprise Gift 🎁
                    <span className="text-[10px] font-sans font-extrabold uppercase bg-rose-500 text-white px-1.5 py-0.2 rounded-full">Free</span>
                  </span>
                  <p className="text-[11px] text-brand-charcoal/70 truncate">Complimentary handpicked treat inside your box</p>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-right self-end sm:self-auto shrink-0">
              <span className="text-xs text-brand-charcoal/40 line-through">₹149.00</span>
              <span className="font-bold text-xs text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">FREE</span>
            </div>
          </div>
        </div>

        <div className="space-y-2 border-t border-brand-green-light/20 pt-6 text-sm">
          <div className="flex justify-between opacity-80">
            <span>Subtotal</span>
            <span>₹{(order.subtotal / 100).toFixed(2)}</span>
          </div>
          <div className="flex justify-between text-emerald-700 font-medium">
            <span>Surprise Gift 🎁 (1x)</span>
            <span className="font-bold">FREE</span>
          </div>
          {order.discount > 0 && (
            <div className="flex justify-between text-emerald-700 font-medium">
              <span>Discount{order.couponCode ? ` (${order.couponCode})` : ""}</span>
              <span className="font-bold">-₹{(order.discount / 100).toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between opacity-80">
            <span>Delivery</span>
            <span>₹{(order.deliveryFee / 100).toFixed(2)}</span>
          </div>
          <div className="flex justify-between font-bold text-base sm:text-lg text-brand-green pt-4">
            <span>{order.paymentStatus === "PAID" ? "Total paid" : "Total amount"}</span>
            <span>₹{(order.totalAmount / 100).toFixed(2)}</span>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl p-5 sm:p-8 border border-brand-green-light/10 mb-8 min-w-0">
        <h3 className="font-bold text-base sm:text-lg text-brand-green mb-3 sm:mb-4">Delivery Details</h3>
        <p className="opacity-90 text-sm sm:text-base font-semibold">{order.customerName}</p>
        <p className="opacity-90 text-xs sm:text-sm mt-0.5">{order.addressLine1}</p>
        {order.addressLine2 && <p className="opacity-90 text-xs sm:text-sm">{order.addressLine2}</p>}
        <p className="opacity-90 text-xs sm:text-sm">{order.city}, {order.state} - {order.pinCode}</p>
        <p className="opacity-90 text-xs sm:text-sm mt-2 font-medium">Mobile: {order.customerPhone}</p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
        <ReceiptAction
          orderNumber={order.orderNumber}
          adminOrderId={order.adminOrderId}
          paymentStatus={order.paymentStatus}
          fulfillmentStatus={order.fulfillmentStatus}
        />
        <Button asChild className="bg-brand-green text-white hover:bg-brand-green-light w-full sm:w-auto text-xs sm:text-sm h-11 sm:h-12">
          <Link href="/products">Continue Shopping</Link>
        </Button>
      </div>
    </div>
  );
}
