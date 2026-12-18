import { Suspense } from "react";
import { redirect } from "next/navigation";
import { CheckoutClient } from "./CheckoutClient";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { getCustomerSession } from "@/lib/auth";

export const metadata = {
  title: "Checkout | Pink Farm",
};

export const instant = false;

export default async function CheckoutPage() {
  const customerSession = await getCustomerSession();
  if (!customerSession) {
    redirect("/login?redirect=/checkout");
  }

  return (
    <div className="container mx-auto px-4 py-8 md:py-12">
      <nav className="flex items-center gap-2 text-sm text-brand-charcoal opacity-70 mb-8">
        <Link href="/cart" className="hover:text-brand-green">Cart</Link>
        <ChevronRight size={14} />
        <span className="text-brand-green font-medium">Checkout</span>
      </nav>

      <h1 className="font-serif text-3xl md:text-4xl text-brand-green mb-10">Checkout</h1>
      
      <Suspense fallback={<div className="py-12 text-center text-sm font-semibold text-brand-green">Loading checkout...</div>}>
        <CheckoutClient />
      </Suspense>
    </div>
  );
}
