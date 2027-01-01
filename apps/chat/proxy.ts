import { Hosts } from "@xone/contracts/hosts";
import { NextResponse, type NextRequest } from "next/server";

import { isAllowed } from "@/lib/api-access";

/** The origin MCP apps are framed on, when the deployment has one. Read per request, like the allowed hosts. */
const appsOrigin = () => {
  const value = process.env.XONE_APPS_ORIGIN?.trim();
  if (!value || !URL.canParse(value)) return undefined;
  const { protocol, origin } = new URL(value);
  return protocol === "https:" || protocol === "http:" ? origin : undefined;
};

const contentSecurityPolicy = (nonce: string) => {
  const isDev = process.env.NODE_ENV === "development";
  const apps = appsOrigin();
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
    ...(apps ? [`frame-src 'self' ${apps}`] : []),
  ].join("; ");
};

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

/** Runs before the /api rewrite, so a refused call never reaches the agent server. Page responses get a nonce CSP. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname !== "/api" && !pathname.startsWith("/api/"))
    return pageWithCsp(request);
  // Read per request, so the deployment sets it at run time. Next rewrites to the server with the server's own host.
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
  return isAllowed(request.method, pathname)
    ? NextResponse.next()
    : NextResponse.json(
        { error: { code: "not_found", message: "Not found" } },
        { status: 404 },
      );
}

export const config = {
  matcher: [
    "/api/:path*",
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
