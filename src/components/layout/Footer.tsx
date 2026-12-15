"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useSettingsStore } from "@/store/settingsStore";

export function Footer() {
  const pathname = usePathname();
  const storeName = useSettingsStore((state) => state.storeName);
  const supportPhone = useSettingsStore((state) => state.supportPhone);
  const supportEmail = useSettingsStore((state) => state.supportEmail);
  const businessAddress = useSettingsStore((state) => state.businessAddress);
  const fssaiNumber = useSettingsStore((state) => state.fssaiNumber);
  const bottomAnnouncementEnabled = useSettingsStore((state) => state.bottomAnnouncementEnabled);
  const bottomAnnouncementText = useSettingsStore((state) => state.bottomAnnouncementText);
  const hasBottomBanner = Boolean(bottomAnnouncementEnabled && (bottomAnnouncementText ?? "").trim().length > 0);

  const cleanPhone = (supportPhone || "8437504040").replace(/[^0-9]/g, "");

  // Hide footer on admin routes
  if (pathname?.startsWith("/admin")) {
    return null;
  }

  return (
    <footer
      className={`bg-brand-green text-brand-ivory pt-16 border-t border-brand-green-light print:hidden min-w-0 transition-all duration-300 content-visibility-auto ${
        hasBottomBanner ? "pb-36 sm:pb-16" : "pb-28 sm:pb-8"
      }`}
    >
      <div className="container mx-auto px-4 grid grid-cols-1 md:grid-cols-4 gap-12 text-sm">
        <div>
          <div className="flex items-center gap-1 mb-6">
            <Image 
              src="/lotus-logo-gold.png" 
              alt={`${storeName || "Pink Farm"} Logo`} 
              width={180} 
              height={180} 
              sizes="(max-width: 768px) 80px, 95px"
              className="w-[80px] h-[80px] md:w-[95px] md:h-[95px] object-contain -translate-y-[5%] drop-shadow-md -mr-1 md:-mr-2 shrink-0"
            />
            <div className="flex flex-col min-w-0">
              <h3 
                className="font-serif text-3xl md:text-4xl font-extrabold text-brand-ivory tracking-tight leading-none whitespace-nowrap inline-flex items-baseline"
                style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
              >
                {(() => {
                  const name = storeName || "Pink Farm";
                  if (name.toLowerCase().endsWith("m")) {
                    return (
                      <>
                        <span>{name.slice(0, -1)}</span>
                        <span className="relative inline-block">
                          {name.slice(-1)}
                          <span 
                            className="absolute top-[2.5px] md:top-[3px] right-0 text-[5px] md:text-[5.5px] font-sans font-medium text-white tracking-normal leading-none select-none pointer-events-none"
                            aria-label="Trademark"
                          >
                            TM
                          </span>
                        </span>
                      </>
                    );
                  }
                  return (
                    <>
                      <span>{name}</span>
                      <sup className="text-[5px] md:text-[5.5px] font-sans font-medium text-white ml-0.5 select-none pointer-events-none">
                        TM
                      </sup>
                    </>
                  );
                })()}
              </h3>
              <span className="text-[11px] md:text-xs text-brand-champagne/90 tracking-wider font-medium mt-1">
                By Suvana Organics
              </span>
            </div>
          </div>

          {businessAddress && (
            <p className="text-xs opacity-80 leading-relaxed mb-4">
              📍 {businessAddress}
            </p>
          )}

          {/* FSSAI Food Safety License / Registration Badge */}
          <div className="pt-3 border-t border-brand-green-light/25">
            <a
              href="https://foscos.fssai.gov.in/"
              target="_blank"
              rel="noopener noreferrer"
              title="Verify FSSAI Registration on FoSCoS portal"
              className="inline-flex items-center gap-2.5 bg-white text-stone-900 px-3 py-1.5 rounded-lg shadow-sm hover:shadow-md transition-all group"
            >
              <Image
                src="/images/fssai-logo.png"
                alt="FSSAI"
                width={48}
                height={24}
                className="h-5 w-auto object-contain"
              />
              <div className="flex flex-col text-left leading-tight">
                <span className="text-[9px] font-bold text-stone-500 uppercase tracking-wider">
                  Lic. / Reg. No.
                </span>
                <span className="text-[11px] font-mono font-bold text-stone-900 group-hover:text-brand-green transition-colors">
                  {fssaiNumber || "22126026000144"}
                </span>
              </div>
            </a>
          </div>
        </div>

        <div>
          <h4 className="font-bold text-lg mb-6 text-brand-champagne">Shop</h4>
          <ul className="space-y-4 opacity-90">
            <li><Link href="/products" className="hover:text-brand-pink transition-colors">All Products</Link></li>
            <li><Link href="/products?category=makhana" className="hover:text-brand-pink transition-colors">Makhana</Link></li>
            <li><Link href="/products?category=everyday" className="hover:text-brand-pink transition-colors">Everyday Essentials</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="font-bold text-lg mb-6 text-brand-champagne">Help</h4>
          <ul className="space-y-4 opacity-90">
            <li><Link href="/faq" className="hover:text-brand-pink transition-colors">FAQ</Link></li>
            <li><Link href="/shipping" className="hover:text-brand-pink transition-colors">Shipping & Delivery</Link></li>
            <li><Link href="/contact" className="hover:text-brand-pink transition-colors">Contact Us</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="font-bold text-lg mb-6 text-brand-champagne">Legal</h4>
          <ul className="space-y-4 opacity-90">
            <li><Link href="/privacy" className="hover:text-brand-pink transition-colors">Privacy Policy</Link></li>
            <li><Link href="/terms" className="hover:text-brand-pink transition-colors">Terms of Service</Link></li>
          </ul>
        </div>

      </div>

      <div className="container mx-auto px-4 mt-12 pt-8 border-t border-brand-green-light/20 flex flex-col items-center justify-center text-center opacity-90 space-y-3 py-8">
        <p className="text-brand-champagne font-serif text-2xl mb-1">Get in Touch</p>
        <p className="text-sm">
          WhatsApp:{" "}
          <a
            href={`https://wa.me/${cleanPhone.startsWith("91") ? cleanPhone : `91${cleanPhone}`}`}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-brand-pink font-bold transition-colors"
          >
            {supportPhone || "8437504040"}
          </a>
        </p>
        {supportEmail && (
          <p className="text-sm">
            Email:{" "}
            <a
              href={`mailto:${supportEmail}`}
              className="hover:text-brand-pink font-bold transition-colors"
            >
              {supportEmail}
            </a>
          </p>
        )}
        <p className="text-sm">Instagram: <a href="https://instagram.com/pinkfarm.in" target="_blank" rel="noopener noreferrer" className="hover:text-brand-pink font-bold transition-colors">@pinkfarm.in</a></p>
      </div>

      <div className="container mx-auto px-4 mt-8 pt-8 border-t border-brand-green-light/30 flex flex-col md:flex-row items-center justify-between text-xs text-brand-ivory/80">
        <p className="text-center md:text-left">
          &copy; 2026 {storeName || "Pink Farm"}. Developed by{" "}
          <a
            href="https://thecodeforge.vercel.app/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-brand-champagne hover:text-brand-pink hover:underline underline-offset-4 transition-colors"
          >
            CodeForgers
          </a>
          . All rights reserved.
        </p>
        <div className="mt-4 md:mt-0 flex gap-4">
          <span>Secure checkout with UPI, Cards &amp; NetBanking</span>
        </div>
      </div>
    </footer>
  );
}
