import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic gate only: bounces visitors without a session cookie away from
 * app pages. Real verification (token lookup, expiry, closet ownership) happens
 * on the server in every page, action and route handler.
 */
export function proxy(req: NextRequest) {
  if (!req.cookies.has("hanger_session")) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", req.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/closets/:path*", "/closet/:path*", "/profile/:path*"],
};
