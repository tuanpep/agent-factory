import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

import { loginPath } from "./app/_lib/auth";

const SESSION_COOKIE = "xone_session";

/**
 * Runs before the /api rewrite and workspace pages. Refuses a page on another site a rebound DNS name (`Host`) and
 * cross-site writes (`Origin`); sends a page request without a session cookie to `/login`. The server still enforces
 * the session policy and cookie Origin checks, so this is defense in depth and UX, never the auth boundary.
 */
export function proxy(request: NextRequest) {
  const refusal = Hosts.refusal(
    {
      method: request.method,
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
    },
    Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
  );
  if (refusal)
    return NextResponse.json(
      { error: { code: "forbidden", message: refusal } },
      { status: 403 },
    );

  const { pathname, search } = request.nextUrl;
  const isApi = pathname.startsWith("/api");
  const isLogin = pathname.startsWith("/login");
  if (
    !isApi &&
    !isLogin &&
    (request.method === "GET" || request.method === "HEAD") &&
    !request.cookies.get(SESSION_COOKIE)?.value
  ) {
    return NextResponse.redirect(
      new URL(loginPath(`${pathname}${search}`), request.url),
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/api/:path*",
    "/((?!api|_next|login|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
