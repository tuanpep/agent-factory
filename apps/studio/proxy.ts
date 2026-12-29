import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

const contentSecurityPolicy = (nonce: string) => {
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
};

/** Forwarded to the server like /api (next.config.ts), so they get the same checks. */
const WELL_KNOWN = [
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
];

/** A fresh nonce per page request; Next reads the CSP from the request headers to nonce its own scripts. */
function pageWithCsp(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

/**
 * Runs before the /api and well-known rewrites. Refuses a page on another site a rebound DNS name (`Host`) and
 * cross-site writes (`Origin`); the server also enforces the session policy and cookie Origin checks, so this is
 * defense in depth. Page responses get a per-request nonce CSP.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const forwarded =
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    WELL_KNOWN.includes(pathname);
  if (!forwarded) return pageWithCsp(request);
  const refusal = Hosts.refusal(
    {
      method: request.method,
      host: request.headers.get("host"),
      origin: request.headers.get("origin"),
    },
    Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
  );
  return refusal
    ? NextResponse.json(
        { error: { code: "forbidden", message: refusal } },
        { status: 403 },
      )
    : NextResponse.next();
}

export const config = {
  matcher: [
    "/api/:path*",
    // Listed apart from the page matcher below, which skips prefetch requests.
    "/.well-known/oauth-protected-resource/api/mcp",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-authorization-server",
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
