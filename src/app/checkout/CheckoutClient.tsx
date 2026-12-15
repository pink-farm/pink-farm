"use client";

import { useState, useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useCartStore } from "@/store/cartStore";
import { useSettingsStore } from "@/store/settingsStore";
import { Button } from "@/components/ui/Button";
import { useRouter, useSearchParams } from "next/navigation";
import { formatPrice } from "@/lib/utils";
import { 
  Sparkles, 
  ShieldCheck, 
  MapPin, 
  CheckCircle2, 
  Loader2,
  Navigation,
  Crosshair,
  AlertCircle,
  AlertTriangle,
  LogIn,
  CreditCard,
  Lock,
} from "lucide-react";
import Link from "next/link";
import { SurpriseGiftCheckoutRow } from "@/components/checkout/CuteSurpriseGift";
import { useCustomerStore } from "@/store/customerStore";
import { MakhanaLoader } from "@/components/ui/MakhanaLoader";
import { CouponCodeSection } from "@/components/checkout/CouponCodeSection";
import { useHydrated } from "@/lib/use-hydrated";

type RazorpayPaymentResult = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type RazorpayPaymentFailure = {
  error?: {
    code?: unknown;
    source?: unknown;
    step?: unknown;
    reason?: unknown;
  };
};

type RazorpayCheckout = {
  open: () => void;
  on: (event: "payment.failed", handler: (failure: RazorpayPaymentFailure) => void) => void;
};

type RazorpayCheckoutOptions = {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { name: string; contact: string };
  theme: { color: string };
  redirect?: boolean;
  callback_url?: string;
  handler: (response: RazorpayPaymentResult) => void | Promise<void>;
  modal: { ondismiss: () => void };
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckout;
  }
}

let razorpayScriptPromise: Promise<void> | null = null;

async function loadRazorpayCheckout() {
  if (window.Razorpay) return;
  if (!razorpayScriptPromise) {
    // A previous failed load can leave a script element behind. Its load/error
    // event has already fired, so listening to it again would wait forever.
    document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]')?.remove();
    razorpayScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      const timeout = window.setTimeout(() => {
        script.remove();
        reject(new Error("Razorpay Checkout took too long to load. Check your connection and try again."));
      }, 12_000);
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => {
        window.clearTimeout(timeout);
        if (window.Razorpay) resolve();
        else reject(new Error("Razorpay Checkout loaded but did not initialize. Please try again."));
      };
      script.onerror = () => {
        window.clearTimeout(timeout);
        script.remove();
        reject(new Error("Could not load Razorpay Checkout. Check your connection and try again."));
      };
      document.body.appendChild(script);
    });
  }

  try {
    await razorpayScriptPromise;
  } catch (error) {
    razorpayScriptPromise = null;
    throw error;
  }
  if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable. Please try again.");
}

const checkoutSchema = z.object({
  fullName: z.string().min(2, "Full name is required"),
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Valid 10-digit mobile number required"),
  addressLine1: z.string().min(5, "House/flat number and street required"),
  addressLine2: z.string().optional(),
  city: z.string().min(2, "City is required"),
  state: z.string().min(2, "State is required"),
  pinCode: z.string().regex(/^[1-9][0-9]{5}$/, "Valid 6-digit PIN code required"),
});

type CheckoutFormValues = z.infer<typeof checkoutSchema>;
export function CheckoutClient() {
  const { items, clearCart } = useCartStore();
  const appliedCoupon = useCartStore((state) => state.appliedCoupon);
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlError = searchParams?.get("error")?.trim() || "";
  const isLoggedIn = useCustomerStore((state) => state.isLoggedIn);
  const profile = useCustomerStore((state) => state.profile);
  const addresses = useCustomerStore((state) => state.addresses);
  const hydrateCustomer = useCustomerStore((state) => state.hydrateCustomer);
  const logoutCustomer = useCustomerStore((state) => state.logoutCustomer);
  const deliveryFeeSetting = useSettingsStore((state) => state.deliveryFee);
  const freeDeliveryThreshold = useSettingsStore((state) => state.freeDeliveryThreshold);
  const isAcceptingOrders = useSettingsStore((state) => state.isAcceptingOrders);

  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const mounted = useHydrated();
  const [isSuccess, setIsSuccess] = useState(false);

  // Automatic Location Tracking states
  const [isLocating, setIsLocating] = useState(false);
  const [locationSuccess, setLocationSuccess] = useState<string | null>(null);
  const [locationIsApproximate, setLocationIsApproximate] = useState(false);
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  // Autofill helpers
  const [pinLookupLoading, setPinLookupLoading] = useState(false);
  const [pinLookupSuccess, setPinLookupSuccess] = useState<string | null>(null);
  const [hasLoadedSavedAddress, setHasLoadedSavedAddress] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<CheckoutFormValues>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      fullName: "",
      mobile: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      state: "",
      pinCode: "",
    },
  });

  const pinCodeValue = useWatch({ control, name: "pinCode" });
  const mobileValue = useWatch({ control, name: "mobile" });

  // Load the saved delivery address on mount or when logged-in addresses hydrate.
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- restore the user's saved local address into the form after hydration */
    try {
      // Purge any legacy cached guest address for complete guest privacy
      localStorage.removeItem("pinkfarm_guest_address");

      // STRICT GUEST PRIVACY: If user is not logged in (guest), NEVER load or autofill any address.
      if (!isLoggedIn) {
        setHasLoadedSavedAddress(false);
        if (!isDirty) {
          reset({
            fullName: "",
            mobile: "",
            addressLine1: "",
            addressLine2: "",
            city: "",
            state: "",
            pinCode: "",
          });
        }
        return;
      }

      if (isDirty) return;

      const defaultAddr = addresses.find((a) => a.isDefault) || addresses[0];
      if (defaultAddr && defaultAddr.fullName && defaultAddr.addressLine1) {
        const rawPhone = (defaultAddr.phone || profile?.phone || "").replace(/[^0-9]/g, "");
        reset({
          fullName: defaultAddr.fullName || profile?.name || "",
          mobile: rawPhone.length > 10 ? rawPhone.slice(-10) : rawPhone,
          addressLine1: defaultAddr.addressLine1 || "",
          addressLine2: defaultAddr.addressLine2 || "",
          city: defaultAddr.city || "",
          state: defaultAddr.state || "",
          pinCode: defaultAddr.pinCode || "",
        });
        setHasLoadedSavedAddress(true);
      }
    } catch {
      // Ignore localStorage errors
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [reset, isLoggedIn, addresses, profile, isDirty]);

  // Hydrate saved addresses if customer signed in via /login?redirect=/checkout
  useEffect(() => {
    if (!mounted || !isLoggedIn || addresses.length > 0) return;
    let cancelled = false;
    fetch("/api/customer/profile", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          logoutCustomer();
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.profile) {
          hydrateCustomer({
            profile: data.profile,
            addresses: Array.isArray(data.addresses) ? data.addresses : [],
            preferences: data.preferences || {},
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mounted, isLoggedIn, addresses.length, hydrateCustomer, logoutCustomer]);

  // Preload Razorpay checkout script so user clicks trigger payment without network delay
  useEffect(() => {
    void loadRazorpayCheckout().catch(() => {});
  }, []);

  // Redirect empty cart to /cart outside render unless showing a payment error returned from gateway
  useEffect(() => {
    if (mounted && items.length === 0 && !isSuccess && !urlError) {
      router.replace("/cart");
    }
  }, [mounted, items.length, isSuccess, urlError, router]);

  // Real-time Postal PIN Code lookup for auto-filling City & State
  useEffect(() => {
    if (!pinCodeValue || pinCodeValue.length !== 6 || !/^[1-9][0-9]{5}$/.test(pinCodeValue)) {
      return;
    }

    let isCancelled = false;
    const lookupPin = async () => {
      setPinLookupLoading(true);
      try {
        const res = await fetch(`https://api.postalpincode.in/pincode/${pinCodeValue}`);
        const data = await res.json();
        if (!isCancelled && data && data[0] && data[0].Status === "Success" && data[0].PostOffice?.length > 0) {
          const po = data[0].PostOffice[0];
          const detectedCity = po.District || po.Block || po.Name;
          const detectedState = po.State;
          if (detectedCity) setValue("city", detectedCity, { shouldValidate: true });
          if (detectedState) setValue("state", detectedState, { shouldValidate: true });
          setPinLookupSuccess(`${detectedCity}, ${detectedState}`);
        } else {
          setPinLookupSuccess(null);
        }
      } catch {
        // Quietly fail lookup; user can manually type
      } finally {
        if (!isCancelled) setPinLookupLoading(false);
      }
    };

    lookupPin();

    return () => {
      isCancelled = true;
    };
  }, [pinCodeValue, setValue]);

  // Automatic Location Tracking via Browser Geolocation & Reverse Geocoding
  const handleUseCurrentLocation = () => {
    if (typeof window === "undefined") return;
    if (!navigator.geolocation) {
      setLocationError("Automatic location tracking is not supported by your browser.");
      return;
    }

    setIsLocating(true);
    setLocationError(null);
    setLocationSuccess(null);
    setLocationIsApproximate(false);
    setLocationAccuracy(null);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        try {
          const { latitude, longitude } = position.coords;
          const res = await fetch(`/api/reverse-geocode?lat=${latitude}&lon=${longitude}`);
          const data = await res.json();

          if (res.ok && data.success) {
            // Always replace address fields so a previous saved address is
            // never mistaken for the result of this GPS lookup.
            setValue("addressLine1", data.addressLine1 || "", { shouldValidate: true });
            setValue("addressLine2", data.addressLine2 || "", { shouldValidate: true });
            setValue("city", data.city || "", { shouldValidate: true });
            setValue("state", data.state || "", { shouldValidate: true });
            setValue("pinCode", data.pinCode || "", { shouldValidate: true });
            setPinLookupSuccess(data.city && data.state ? `${data.city}, ${data.state}` : null);

            const gpsAccuracy = Math.round(position.coords.accuracy);
            const summary = [data.addressLine1, data.addressLine2, data.city, data.state, data.pinCode].filter(Boolean).join(", ");
            const hasStreetAddress = Boolean(data.hasStreetAddress && data.addressLine1);
            setLocationAccuracy(gpsAccuracy);
            setLocationIsApproximate(!hasStreetAddress || gpsAccuracy > 100);
            setLocationSuccess(summary);
            setTimeout(() => {
              setLocationSuccess(null);
              setLocationIsApproximate(false);
              setLocationAccuracy(null);
            }, 10000);
          } else {
            setLocationError("Could not pinpoint exact address details. Please verify your address below.");
          }
        } catch {
          setLocationError("Error detecting address. Please enter details manually.");
        } finally {
          setIsLocating(false);
        }
      },
      (geoError) => {
        setIsLocating(false);
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setLocationError("Location permission denied. Please allow location permissions in your browser or type manually.");
        } else if (geoError.code === geoError.POSITION_UNAVAILABLE) {
          setLocationError("GPS location information is currently unavailable.");
        } else if (geoError.code === geoError.TIMEOUT) {
          setLocationError("Location request timed out. Please try again or type manually.");
        } else {
          setLocationError("Unable to retrieve location. Please type manually.");
        }
      },
      {
        enableHighAccuracy: true,
        // Wait for a fresh, more accurate fix; cached positions can point to a
        // nearby road or neighborhood instead of the current delivery point.
        timeout: 25000,
        maximumAge: 0,
      }
    );
  };

  if (!mounted) return null;

  if (items.length === 0 && !isSuccess) {
    if (!urlError) return null;
    return (
      <div className="max-w-lg mx-auto bg-white rounded-3xl p-6 sm:p-8 border border-red-200 shadow-sm text-center space-y-5 my-8">
        <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-200">
          <AlertCircle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h2 className="font-serif text-2xl font-bold text-brand-green">Payment Was Not Completed</h2>
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">{urlError}</p>
          <p className="text-xs text-brand-charcoal/70 leading-relaxed">
            No payment confirmation was received. Please add your items again or return to the store.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <Button asChild className="flex-1 bg-brand-green text-white hover:bg-brand-green-light">
            <Link href="/products">Browse Products</Link>
          </Button>
          <Button asChild variant="outline" className="flex-1">
            <Link href="/cart">View Cart</Link>
          </Button>
        </div>
      </div>
    );
  }

  const subtotal = items.reduce((acc, item) => acc + item.price * item.quantity, 0);
  const isFreeDelivery = freeDeliveryThreshold > 0 && subtotal >= freeDeliveryThreshold;
  const deliveryFee = subtotal > 0 ? (isFreeDelivery ? 0 : (deliveryFeeSetting ?? 5000)) : 0;
  
  const discountAmount = appliedCoupon?.discount ?? 0;
  const total = Math.max(0, subtotal - discountAmount + deliveryFee);

  const clearSavedAddress = () => {
    try {
      localStorage.removeItem("pinkfarm_guest_address");
      reset({
        fullName: "",
        mobile: "",
        addressLine1: "",
        addressLine2: "",
        city: "",
        state: "",
        pinCode: "",
      });
      setHasLoadedSavedAddress(false);
      setPinLookupSuccess(null);
      setLocationSuccess(null);
    } catch {
      // Ignore
    }
  };

  const handlePayOrder = async (data: CheckoutFormValues) => {
    if (!isAcceptingOrders) {
      setError("Online orders are currently paused by the store admin. Please try again later.");
      return;
    }
    setIsProcessing(true);
    setError("");


    try {
      await loadRazorpayCheckout();

      // Sanitize items so we don't send huge base64 images or unnecessary client fields
      const checkoutItems = items.map((item) => ({
        id: item.id,
        slug: item.slug,
        variantId: item.variantId,
        variantName: item.variantName,
        name: item.name,
        quantity: item.quantity,
      }));

      // Create the order and Razorpay payment session using server-validated prices.
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          customerDetails: data, 
          items: checkoutItems, 
          couponCode: appliedCoupon?.code,
        }),
      });

      const responseData = await res.json().catch(() => ({}));

      if (!res.ok) {
        console.error("[Checkout Failure]", { status: res.status, error: responseData.error, code: responseData.code });
        throw new Error(responseData.error || "Failed to process payment");
      }

      if (!responseData.orderCreated || !responseData.razorpayOrderId || !responseData.razorpayKeyId) {
        throw new Error("Unable to start payment. Please try again.");
      }

      let paymentVerificationStarted = false;
      const RazorpayConstructor = window.Razorpay;
      if (!RazorpayConstructor) throw new Error("Razorpay Checkout is unavailable. Please try again.");
      const razorpay = new RazorpayConstructor({
        key: responseData.razorpayKeyId,
        amount: responseData.amount,
        currency: responseData.currency,
        name: "Pink Farm",
        description: `Order ${responseData.orderNumber}`,
        order_id: responseData.razorpayOrderId,
        prefill: { name: data.fullName, contact: data.mobile },
        theme: { color: "#246b45" },
        redirect: true,
        callback_url: typeof window !== "undefined" ? `${window.location.origin}/api/razorpay/callback` : undefined,
        handler: async (payment) => {
          paymentVerificationStarted = true;
          try {
            const verification = await fetch("/api/verify-payment", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orderId: responseData.orderId, ...payment }),
            });
            const verificationData = await verification.json().catch(() => ({}));
            if (!verification.ok || !verificationData.success) {
              throw new Error(verificationData.error || "Payment confirmation is still pending.");
            }
            setIsSuccess(true);
            clearCart();
            if (!isLoggedIn) {
              reset({
                fullName: "",
                mobile: "",
                addressLine1: "",
                addressLine2: "",
                city: "",
                state: "",
                pinCode: "",
              });
              setHasLoadedSavedAddress(false);
              try {
                localStorage.removeItem("pinkfarm_guest_address");
              } catch {
                // Ignore
              }
            }
            if (typeof window !== "undefined" && window.pinkfarmNavigate) {
              window.pinkfarmNavigate(`/order/${responseData.orderNumber}`);
            } else {
              router.push(`/order/${responseData.orderNumber}`);
            }
          } catch (verificationError) {
            setError(verificationError instanceof Error ? `${verificationError.message} Your order reference is ${responseData.orderNumber}.` : `Payment confirmation is pending. Your order reference is ${responseData.orderNumber}.`);
            setIsProcessing(false);
          }
        },
        modal: {
          ondismiss: () => {
            if (!paymentVerificationStarted) {
              void fetch("/api/checkout/cancel", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  orderId: responseData.orderId,
                  razorpayOrderId: responseData.razorpayOrderId,
                  cancelToken: responseData.cancelToken,
                }),
              });
              setError("Payment was cancelled. Your cart is still here if you want to try again.");
              setIsProcessing(false);
            }
          },
        },
      });
      razorpay.on("payment.failed", (failure) => {
        void fetch("/api/checkout/payment-failed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: responseData.orderId,
            razorpayOrderId: responseData.razorpayOrderId,
            cancelToken: responseData.cancelToken,
            failure: {
              code: failure?.error?.code,
              source: failure?.error?.source,
              step: failure?.error?.step,
              reason: failure?.error?.reason,
            },
          }),
        }).catch(() => {});
        setError("Payment was not completed. Your cart is still here. Please try again or choose another payment method.");
        setIsProcessing(false);
      });
      razorpay.open();

    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
      setIsProcessing(false);
    }
  };

  const onSubmit = async (data: CheckoutFormValues) => handlePayOrder(data);

  return (
    <div className="flex flex-col lg:flex-row gap-8 lg:gap-10 xl:gap-12 min-w-0 pb-28 sm:pb-16">
      {/* Checkout Form */}
      <div className="flex-[2]">
        {/* Disclaimer for Login / Authenticated Status Banner */}
        {isLoggedIn ? (
          <div className="bg-gradient-to-r from-emerald-50 via-teal-50/50 to-emerald-50 border border-emerald-200 rounded-2xl p-4 sm:p-5 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-serif font-bold text-sm sm:text-base text-brand-green">
                    Logged in as {profile?.name || profile?.phone || "Pink Farm Member"}
                  </h3>
                  <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    Verified Account
                  </span>
                </div>
                <p className="text-xs text-brand-charcoal/80 mt-0.5">
                  ✨ Real-time parcel tracking, order history &amp; saved receipts are enabled for this order.
                </p>
              </div>
            </div>
            {hasLoadedSavedAddress && (
              <div className="flex items-center gap-2 self-start sm:self-auto bg-white/90 border border-emerald-200 px-2.5 py-1.5 rounded-xl text-xs">
                <span className="text-emerald-700 font-medium">Autofilled saved details</span>
                <button
                  type="button"
                  onClick={clearSavedAddress}
                  className="text-brand-charcoal/60 hover:text-rose-600 underline font-semibold text-[11px]"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        ) : (
          /* Prominent Guest Ordering Disclaimer Box */
          <div className="bg-gradient-to-br from-amber-50 via-orange-50/30 to-amber-50/70 border-2 border-amber-300/90 rounded-2xl p-4 sm:p-5 mb-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-amber-200/80">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-serif font-bold text-base text-amber-950">
                      Ordering as Guest? Important Notice
                    </h3>
                    <span className="text-[10px] font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full uppercase tracking-wider border border-amber-300">
                      Guest Mode
                    </span>
                  </div>
                  <p className="text-xs text-amber-900/85 mt-1 leading-relaxed">
                    We recommend logging in before checkout. Please review the <strong>disadvantages of ordering as a guest:</strong>
                  </p>
                </div>
              </div>

              <Link
                href="/login?redirect=/checkout"
                className="self-start sm:self-auto inline-flex items-center gap-1.5 bg-brand-green hover:bg-brand-green-light text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-xs hover:shadow-md transition-all shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Log In / Sign Up</span>
              </Link>
            </div>

            {/* List of Disadvantages of ordering as guest */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3.5">
              <div className="flex items-start gap-2 bg-white/75 p-2.5 rounded-xl border border-amber-200/70 text-xs text-amber-950 shadow-2xs">
                <span className="text-rose-600 font-bold shrink-0 mt-0.5 text-sm leading-none">✕</span>
                <div>
                  <strong className="block text-amber-950 font-bold">Unable to Track Order in Real-Time</strong>
                  <span className="text-[11px] text-amber-900/80">Guest orders cannot be tracked via your account dashboard or live delivery timeline.</span>
                </div>
              </div>

              <div className="flex items-start gap-2 bg-white/75 p-2.5 rounded-xl border border-amber-200/70 text-xs text-amber-950 shadow-2xs">
                <span className="text-rose-600 font-bold shrink-0 mt-0.5 text-sm leading-none">✕</span>
                <div>
                  <strong className="block text-amber-950 font-bold">No Order History &amp; Receipts</strong>
                  <span className="text-[11px] text-amber-900/80">You won&apos;t be able to look up previous orders or access order receipts later.</span>
                </div>
              </div>

              <div className="flex items-start gap-2 bg-white/75 p-2.5 rounded-xl border border-amber-200/70 text-xs text-amber-950 shadow-2xs">
                <span className="text-rose-600 font-bold shrink-0 mt-0.5 text-sm leading-none">✕</span>
                <div>
                  <strong className="block text-amber-950 font-bold">Addresses Won&apos;t Be Saved</strong>
                  <span className="text-[11px] text-amber-900/80">Delivery details are not saved for 1-click reordering; you will need to re-type them next time.</span>
                </div>
              </div>

              <div className="flex items-start gap-2 bg-white/75 p-2.5 rounded-xl border border-amber-200/70 text-xs text-amber-950 shadow-2xs">
                <span className="text-rose-600 font-bold shrink-0 mt-0.5 text-sm leading-none">✕</span>
                <div>
                  <strong className="block text-amber-950 font-bold">No 1-Click Fast Reordering</strong>
                  <span className="text-[11px] text-amber-900/80">Reordering favourite snacks takes longer without an account order dashboard.</span>
                </div>
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-amber-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-amber-900/80">
              <span className="italic">
                Prefer to proceed without logging in? You may still complete your delivery details below.
              </span>

            </div>
          </div>
        )}

        <div className="bg-white rounded-3xl p-4 sm:p-6 md:p-8 border border-brand-green-light/15 shadow-sm min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 pb-4 border-b border-brand-green-light/15 gap-3">
            <div>
              <h2 className="font-serif text-2xl text-brand-green font-bold">Delivery Address</h2>
              <p className="text-xs text-brand-charcoal/70 mt-0.5">
                Supports GPS auto-location, browser autofill &amp; PIN code detection
              </p>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  setValue("fullName", "Pink Farm Member", { shouldValidate: true });
                  setValue("mobile", "9876543210", { shouldValidate: true });
                  setValue("addressLine1", "Plot 18, Phase 2, Dugri", { shouldValidate: true });
                  setValue("city", "Ludhiana", { shouldValidate: true });
                  setValue("state", "Punjab", { shouldValidate: true });
                  setValue("pinCode", "141003", { shouldValidate: true });
                  setPinLookupSuccess("Ludhiana, Punjab");
                  setHasLoadedSavedAddress(true);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-brand-green font-bold bg-brand-pink/40 hover:bg-brand-pink/80 px-3 py-1.5 rounded-full border border-brand-pink-accent/50 cursor-pointer transition-colors"
                title="Quick fill sample delivery details"
              >
                <Sparkles className="w-3.5 h-3.5 text-brand-green" />
                <span>Quick Fill Address</span>
              </button>
            </div>
          </div>

          {/* Automatic Location Tracking Box (Blinkit / Swiggy / Zepto style) */}
          <div className="mb-6 p-4 rounded-2xl bg-gradient-to-r from-emerald-50/70 via-brand-cream/60 to-emerald-50/70 border border-emerald-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="relative">
                <div className="w-10 h-10 rounded-full bg-brand-green text-white flex items-center justify-center shadow-xs">
                  <Crosshair className={`w-5 h-5 ${isLocating ? 'animate-spin text-emerald-300' : ''}`} />
                </div>
                {isLocating && (
                  <span className="absolute -top-1 -right-1 flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-serif font-bold text-sm text-brand-green flex items-center gap-1.5">
                  <span>Automatic Location Tracking</span>
                  <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-full font-sans font-bold uppercase tracking-wider">
                    GPS
                  </span>
                </h3>
                <p className="text-xs text-brand-charcoal/75">
                  Finds your GPS position and fills address details available for that spot
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleUseCurrentLocation}
              disabled={isLocating}
              className="flex items-center justify-center gap-2 bg-brand-green hover:bg-brand-green-light active:scale-95 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-xs hover:shadow-md transition-all cursor-pointer whitespace-nowrap self-stretch sm:self-auto"
            >
              {isLocating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Detecting GPS Location...</span>
                </>
              ) : (
                <>
                  <Navigation className="w-4 h-4" />
                  <span>Use Current Location</span>
                </>
              )}
            </button>
          </div>

          {/* Location Success or Error Notifications */}
          {locationSuccess && (
            <div className={`mb-5 p-3 rounded-xl border text-xs flex items-start gap-2 animate-fadeIn ${locationIsApproximate ? "bg-amber-50 border-amber-300 text-amber-900" : "bg-emerald-50 border-emerald-300 text-emerald-800"}`}>
              {locationIsApproximate ? <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
              <div className="flex-1">
                <span className="font-bold">{locationIsApproximate ? "GPS location found — address needs review" : "Address details found"}</span>
                <p className={`text-[11px] mt-0.5 leading-snug ${locationIsApproximate ? "text-amber-800" : "text-emerald-700"}`}>
                  {locationSuccess}
                  {locationAccuracy !== null && ` (GPS accuracy about ${locationAccuracy} m)`}
                  {locationIsApproximate && " The village/area is in Landmark / Area. Enter your house or street above if it is not listed; map data may not include building-level addresses."}
                </p>
              </div>
            </div>
          )}

          {locationError && (
            <div className="mb-5 p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="leading-snug">{locationError}</p>
              </div>
              <button
                type="button"
                onClick={() => setLocationError(null)}
                className="text-amber-700 hover:text-amber-900 font-bold ml-1 text-xs"
              >
                ✕
              </button>
            </div>
          )}

          <form id="checkout-form" onSubmit={handleSubmit(onSubmit)} className="space-y-5" autoComplete={isLoggedIn ? "on" : "off"}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-1.5">
                <label htmlFor="fullName" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                  Full Name *
                </label>
                <input 
                  id="fullName"
                  {...register("fullName")} 
                  type="text"
                  name="fullName"
                  autoComplete={isLoggedIn ? "name" : "off"}
                  placeholder="e.g. Priya Sharma"
                  className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
                />
                {errors.fullName && <p className="text-red-500 text-xs mt-1">{errors.fullName.message}</p>}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="mobile" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                  Mobile Number (for delivery SMS &amp; tracking) *
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-brand-charcoal/60 font-medium">
                    +91
                  </span>
                  <input 
                    id="mobile"
                    {...register("mobile")} 
                    type="tel" 
                    name="mobile"
                    autoComplete={isLoggedIn ? "tel" : "off"}
                    maxLength={10}
                    placeholder="9876543210" 
                    className="w-full pl-12 pr-3 py-3 border border-brand-green-light/25 rounded-xl text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
                  />
                </div>
                {errors.mobile && <p className="text-red-500 text-xs mt-1">{errors.mobile.message}</p>}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="addressLine1" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                House / Flat No., Building &amp; Street *
              </label>
              <input 
                id="addressLine1"
                {...register("addressLine1")} 
                type="text"
                name="addressLine1"
                autoComplete={isLoggedIn ? "street-address address-line1" : "off"}
                placeholder="e.g. Flat 402, Green Orchid Apartments, 12th Main Road"
                className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
              />
              {errors.addressLine1 && <p className="text-red-500 text-xs mt-1">{errors.addressLine1.message}</p>}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="addressLine2" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                Landmark / Area (Optional)
              </label>
              <input 
                id="addressLine2"
                {...register("addressLine2")} 
                type="text"
                name="addressLine2"
                autoComplete={isLoggedIn ? "address-line2" : "off"}
                placeholder="e.g. Near City Hospital or Sector 14"
                className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="space-y-1.5 md:col-span-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="pinCode" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                    PIN Code *
                  </label>
                  {pinLookupLoading && (
                    <span className="flex items-center gap-1 text-[11px] text-brand-green font-medium">
                      <Loader2 className="w-3 h-3 animate-spin" /> Lookup...
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input 
                    id="pinCode"
                    {...register("pinCode", { onChange: () => setPinLookupSuccess(null) })}
                    type="text"
                    name="pinCode"
                    autoComplete={isLoggedIn ? "postal-code" : "off"}
                    inputMode="numeric"
                    maxLength={6} 
                    placeholder="6 digits"
                    className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm font-mono focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
                  />
                  {pinLookupSuccess && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 absolute right-3 top-1/2 -translate-y-1/2" />
                  )}
                </div>
                {errors.pinCode && <p className="text-red-500 text-xs mt-1">{errors.pinCode.message}</p>}
                {pinLookupSuccess && (
                  <p className="text-[11px] text-emerald-700 font-medium flex items-center gap-1 mt-1">
                    <MapPin className="w-3 h-3 shrink-0" /> {pinLookupSuccess}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 md:col-span-1">
                <label htmlFor="city" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                  City / District *
                </label>
                <input 
                  id="city"
                  {...register("city")} 
                  type="text"
                  name="city"
                  autoComplete={isLoggedIn ? "address-level2" : "off"}
                  placeholder="e.g. New Delhi"
                  className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
                />
                {errors.city && <p className="text-red-500 text-xs mt-1">{errors.city.message}</p>}
              </div>

              <div className="space-y-1.5 md:col-span-1">
                <label htmlFor="state" className="text-xs font-bold text-brand-charcoal uppercase tracking-wider">
                  State *
                </label>
                <input 
                  id="state"
                  {...register("state")} 
                  type="text"
                  name="state"
                  autoComplete={isLoggedIn ? "address-level1" : "off"}
                  placeholder="e.g. Delhi"
                  className="w-full border border-brand-green-light/25 rounded-xl p-3 text-sm focus:outline-none focus:border-brand-green focus:ring-1 focus:ring-brand-green transition-all" 
                />
                {errors.state && <p className="text-red-500 text-xs mt-1">{errors.state.message}</p>}
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Order Summary & Payment */}
      <div className="flex-1 min-w-0">
        <div className="bg-brand-cream p-4 sm:p-6 md:p-8 rounded-3xl lg:sticky lg:top-24 border border-brand-green-light/10 shadow-sm min-w-0 [transform:translateZ(0)] [backface-visibility:hidden]">
          <h2 className="font-serif text-xl sm:text-2xl text-brand-green mb-5 sm:mb-6 font-bold">Review &amp; Place Order</h2>
          
          <div className="space-y-3 mb-4 max-h-60 sm:max-h-72 overflow-y-auto pr-1 min-w-0">
            {items.map(item => (
              <div key={`${item.id}-${item.variantId || ""}-${item.variantName || ""}`} className="flex justify-between items-start text-sm py-1 min-w-0">
                <div className="flex gap-2.5 sm:gap-3 min-w-0 flex-1">
                  <span className="font-bold text-brand-green shrink-0">{item.quantity}x</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-brand-green truncate">{item.name}</p>
                    {item.variantName && <p className="opacity-70 text-xs truncate">{item.variantName}</p>}
                  </div>
                </div>
                <span className="font-medium shrink-0 ml-2">₹{formatPrice(item.price * item.quantity)}</span>
              </div>
            ))}
          </div>

          {/* Surprise Gift automatically listed cleanly with no vertical clipping */}
          <div className="mb-6 pb-6 border-b border-brand-green-light/20 min-w-0">
            <SurpriseGiftCheckoutRow />
          </div>
          
          <CouponCodeSection subtotal={subtotal} phone={mobileValue} />
          <div className="space-y-3 text-sm opacity-90 mb-6 pb-6 border-b border-brand-green-light/20 min-w-0">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>₹{formatPrice(subtotal)}</span>
            </div>
            <div className="flex justify-between text-emerald-700 font-medium">
              <span className="flex items-center gap-1.5">
                <span>Surprise Gift 🎁</span>
                <span className="text-[10px] bg-pink-100 text-rose-700 font-bold px-1.5 py-0.5 rounded-full">Included</span>
              </span>
              <span className="font-bold">FREE</span>
            </div>
            {appliedCoupon && discountAmount > 0 && (
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>Coupon Discount ({appliedCoupon.code})</span>
                <span>-₹{formatPrice(discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Delivery</span>
              <span>{deliveryFee === 0 ? <strong className="text-emerald-600 font-bold">FREE</strong> : `₹${formatPrice(deliveryFee)}`}</span>
            </div>
          </div>
          
          <div className="flex justify-between items-baseline font-bold text-lg sm:text-xl text-brand-green mb-6 min-w-0">
            <span>Total Payable</span>
            <span className="shrink-0 ml-2">₹{formatPrice(total)}</span>
          </div>

          {(error || urlError) && (
            <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm mb-6 border border-red-200">
              {error || urlError}
            </div>
          )}
          
          <div className="mb-6">
            <label className="text-xs font-bold uppercase tracking-wider text-brand-charcoal block mb-2">
              Payment Method
            </label>

            <div className="p-4 rounded-2xl border-2 border-brand-green bg-emerald-50/70 shadow-xs flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-brand-green text-white flex items-center justify-center shrink-0 shadow-xs">
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-bold text-sm text-brand-green">Pay securely with Razorpay</p>
                    <span className="text-[10px] bg-emerald-700 text-white font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                      UPI · Cards · NetBanking
                    </span>
                  </div>
                  <p className="text-xs text-brand-charcoal/70 mt-0.5">
                    Your payment is encrypted and verified before your order is confirmed.
                  </p>
                </div>
              </div>
            </div>
          </div>
          
          <Button 
            type="submit"
            form="checkout-form"
            size="lg" 
            className="w-full text-base h-14 shadow-md hover:shadow-lg transition-colors font-bold cursor-pointer [transform:translateZ(0)] [backface-visibility:hidden]"
            disabled={isProcessing || !isAcceptingOrders}
          >
            {isProcessing ? (
              <span className="flex items-center justify-center gap-2">
                <MakhanaLoader size="xs" text="" subtext="" speedSec={1.2} />
                <span>Opening secure checkout...</span>
              </span>
            ) : !isAcceptingOrders ? (
              "Orders Temporarily Paused"
            ) : (
              <span className="flex items-center justify-center gap-2">
                <Lock size={16} />
                <span>Place Order · ₹{formatPrice(total)}</span>
              </span>
            )}
          </Button>

          {isProcessing && (
            <MakhanaLoader
              fullScreen
              size="xl"
              text="Processing Your Order..."
              subtext="Securing your fresh favourites"
            />
          )}

          <p className="text-[11px] text-center text-brand-charcoal/60 mt-3 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>256-Bit SSL Encrypted &amp; Verified Checkout</span>
          </p>
        </div>
      </div>
    </div>
  );
}
