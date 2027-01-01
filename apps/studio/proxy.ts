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

const WORKSPACE_ADMIN_PATHS = [
  "/admin/members",
  "/admin/teams",
  "/admin/workspace-secrets",
];

const APPROVER_PATHS = ["/admin/approvals"];

function serverUrl() {
  return (
    process.env.XONE_SERVER_URL ??
    `http://localhost:${process.env.XONE_PORT ?? "3001"}`
  );
}

/** Admin pages are refused here, before the page renders. The API still enforces every route. */
async function refuseAdmin(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname !== "/admin" && !pathname.startsWith("/admin/"))
    return undefined;
  const cookie = request.headers.get("cookie") ?? "";
  const response = await fetch(`${serverUrl()}/api/auth/me`, {
    headers: { cookie },
    cache: "no-store",
  }).catch(() => undefined);
  if (!response || response.status === 401) {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = `?next=${encodeURIComponent(pathname)}`;
    return NextResponse.redirect(login);
  }
  if (!response.ok) return refusalPage(request, 403);
  const me = (await response.json()) as {
    role?: string;
    approver?: boolean;
    workspacesEnforced?: boolean;
    workspaces?: { role?: string }[];
  };
  const installAdmin = me.role === "admin";
  const approver = me.approver === true;
  const workspaceAdmin =
    me.workspacesEnforced === true &&
    (me.workspaces ?? []).some((item) => item.role === "admin");
  const matches = (paths: readonly string[]) =>
    paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  const workspacePath = pathname === "/admin" || matches(WORKSPACE_ADMIN_PATHS);
  const approverPath = pathname === "/admin" || matches(APPROVER_PATHS);
  if (
    installAdmin ||
    (workspaceAdmin && workspacePath) ||
    (approver && approverPath)
  )
    return undefined;
  return refusalPage(request, 403);
}

function refusalPage(request: NextRequest, status: number) {
  const vietnamese = request.cookies.get("DX_LOCALE")?.value === "vi";
  const title = vietnamese ? "Cần quyền quản trị" : "Admin role required";
  const hint = vietnamese
    ? "Trang này chỉ dành cho quản trị viên."
    : "This page is limited to administrators.";
  const response = new NextResponse(
    `<!doctype html><html lang="${vietnamese ? "vi" : "en"}"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${hint}</p><p><a href="/">${vietnamese ? "Về trang chủ" : "Go home"}</a></p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
  return response;
}

/**
 * Runs before the /api and well-known rewrites. Refuses a page on another site a rebound DNS name (`Host`) and
 * cross-site writes (`Origin`); the server also enforces the session policy and cookie Origin checks, so this is
 * defense in depth. Page responses get a per-request nonce CSP. An Admin address is refused unless the session may
 * open it.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const forwarded =
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    WELL_KNOWN.includes(pathname);
  if (!forwarded) {
    const refused = await refuseAdmin(request);
    return refused ?? pageWithCsp(request);
  }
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
    {
      source: "/admin",
    },
    {
      source: "/admin/:path*",
    },
  ],
};
