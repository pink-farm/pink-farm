import Link from "next/link";
import { Metadata } from "next";
import ComboBuilder from "@/components/products/ComboBuilder";
import { getCachedPublicStoreSettings, getCachedStoreProducts } from "@/lib/cachedStore";
import { pickComboProductData } from "@/lib/mediaUrl";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getCachedPublicStoreSettings();
  const title = `${settings.comboTitlePrefix || "Curate Your"} ${settings.comboTitleHighlight || "Pink Farm Combo"} | ${settings.storeName || "Pink Farm"}`;
  const description = settings.comboSubtitle || "Build your custom combo of delicious makhana snacks and unlock exclusive bundle discounts.";

  return {
    title,
    description,
    openGraph: {
      title,
      description,
    },
  };
}

export default async function ComboPage() {
  const [settings, products] = await Promise.all([
    getCachedPublicStoreSettings(),
    getCachedStoreProducts(),
  ]);
  const comboProducts = products.map(pickComboProductData);

  if (settings.comboEnabled === false) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center px-4 py-20 text-center bg-brand-cream/40">
        <h1 className="font-serif text-3xl text-brand-green mb-3">Combo Builder Unavailable</h1>
        <p className="text-brand-charcoal/70 max-w-md mb-6 text-sm">
          Custom combos are currently paused. Explore our full collection of freshly roasted makhanas and pantry essentials instead!
        </p>
        <Link
          href="/products"
          className="px-6 py-3 rounded-full bg-brand-green text-white font-semibold text-sm hover:bg-brand-green-light transition-colors"
        >
          Browse All Products
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0d1a16] flex flex-col justify-center pb-28 sm:pb-16 min-w-0 w-full">
      <ComboBuilder products={comboProducts} />
    </div>
  );
}
