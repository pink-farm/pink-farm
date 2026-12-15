import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, requireAdminSession, getCustomerSession } from "@/lib/auth";

export async function GET() {
  const cookieStore = await cookies();
  const hasAdminCookie = Boolean(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
  const admin = hasAdminCookie ? await requireAdminSession() : null;
  const customer = await getCustomerSession();

  return NextResponse.json(
    {
      isAdmin: Boolean(admin),
      isCustomer: Boolean(customer),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
