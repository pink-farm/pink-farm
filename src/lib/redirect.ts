import { NextResponse } from "next/server";
import { buildSafeRedirectTarget } from "@/lib/request-security.mjs";

/**
 * Redirect to a relative application path using the request's public origin,
 * preventing internal standalone bind addresses such as 0.0.0.0 from leaking
 * into browser 
 */
export function redirectToAppPath(request: Request, path: string, status: 302 | 303 | 307 | 308 = 307) {
  const target = buildSafeRedirectTarget(request, path);
  if (target.isRelative) {
    return new NextResponse(null, {
      status,
      headers: { Location: target.url },
    });
  }
  return NextResponse.redirect(target.url, { status });
}
