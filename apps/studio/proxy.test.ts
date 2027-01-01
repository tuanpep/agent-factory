// @vitest-environment node

import { existsSync } from "node:fs";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import nextConfig from "./next.config";
import { config, proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

const call = (host: string, init: { method?: string; origin?: string } = {}) =>
  proxy(
    new NextRequest("http://internal/api/agents", {
      method: init.method,
      headers: { host, ...(init.origin ? { origin: init.origin } : {}) },
    }),
  );

it("lets local hosts through and refuses a rebound name", async () => {
  expect((await call("localhost:3002")).status).toBe(200);
  expect((await call("127.0.0.1:3002")).status).toBe(200);
  const refused = await call("rebind.example:3002");
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: { code: "forbidden" } });
});

it("refuses a cross-site write but not a read", async () => {
  const origin = "https://evil.example";
  expect(
    (await call("localhost:3002", { method: "POST", origin })).status,
  ).toBe(403);
  expect((await call("localhost:3002", { method: "GET", origin })).status).toBe(
    200,
  );
  expect(
    (
      await call("localhost:3002", {
        method: "POST",
        origin: "http://localhost:3002",
      })
    ).status,
  ).toBe(200);
});

it("takes the allowed hosts from XONE_ALLOWED_HOSTS", async () => {
  vi.stubEnv("XONE_ALLOWED_HOSTS", "studio.internal");
  expect((await call("studio.internal")).status).toBe(200);
  expect((await call("localhost:3002")).status).toBe(403);
});

const page = (path = "/agents") =>
  proxy(new NextRequest(`http://localhost:3002${path}`));

it("sends a fresh nonce CSP with strict-dynamic on page responses", async () => {
  const first = await page();
  const policy = first.headers.get("content-security-policy") ?? "";
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).toContain(
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
  );
  expect(policy).toContain("connect-src 'self'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("base-uri 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect((await page()).headers.get("content-security-policy")).not.toBe(
    policy,
  );
});

it("allows eval only in development", async () => {
  expect((await page()).headers.get("content-security-policy")).not.toContain(
    "'unsafe-eval'",
  );
  vi.stubEnv("NODE_ENV", "development");
  expect((await page()).headers.get("content-security-policy")).toContain(
    "'unsafe-eval'",
  );
});

it("sends HSTS from next.config headers", async () => {
  const rules = (await nextConfig.headers?.()) ?? [];
  const headers = rules.flatMap((rule) => rule.headers);
  const hsts = headers.find(
    (header) => header.key.toLowerCase() === "strict-transport-security",
  );
  expect(hsts?.value).toMatch(/max-age=\d+/);
});

const wellKnown = [
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
];

it("forwards exactly the sign-in metadata paths outside /api", async () => {
  const rewrites = await nextConfig.rewrites?.();
  const sources = (Array.isArray(rewrites) ? rewrites : []).map(
    (rule) => rule.source,
  );
  expect(sources).toEqual(["/api/:path*", ...wellKnown]);
  /** Named in the matcher too, so a prefetch header cannot skip the check. */
  expect(config.matcher).toEqual(expect.arrayContaining(wellKnown));
});

it("checks the Host of the sign-in metadata like /api", async () => {
  for (const path of wellKnown) {
    const call = (host: string) =>
      proxy(new NextRequest(`http://internal${path}`, { headers: { host } }));
    expect((await call("rebind.example:3002")).status).toBe(403);
    expect((await call("localhost:3002")).status).toBe(200);
  }
});

it("lets a non-admin approver open the approval queue and refuses other Admin pages", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        role: "contributor",
        approver: true,
      }),
    ),
  );
  const allowed = await proxy(
    new NextRequest("http://localhost:3002/admin/approvals", {
      headers: { cookie: "xone_session=token" },
    }),
  );
  expect(allowed.status).toBe(200);
  const refused = await proxy(
    new NextRequest("http://localhost:3002/admin/users", {
      headers: { cookie: "xone_session=token" },
    }),
  );
  expect(refused.status).toBe(403);
  vi.unstubAllGlobals();
});

it("refuses an Admin address when the session is a builder", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        role: "contributor",
        workspacesEnforced: true,
        workspaces: [{ role: "builder" }],
      }),
    ),
  );
  const refused = await proxy(
    new NextRequest("http://localhost:3002/admin/users", {
      headers: { cookie: "xone_session=token" },
    }),
  );
  expect(refused.status).toBe(403);
  vi.unstubAllGlobals();
});

/** proxy.ts matches /api with case, so a rewrite that ignored it would forward /API/... unchecked. */
it("does not rewrite a differently cased /api path to the server", async () => {
  const rewrites = await nextConfig.rewrites?.();
  if (!Array.isArray(rewrites)) throw new Error("expected a list of rewrites");
  /** Compiled the way the Next server compiles it. */
  const { match } = buildCustomRoute(
    "rewrite",
    rewrites[0],
    undefined,
    nextConfig.experimental?.caseSensitiveRoutes,
  );
  expect(match("/api/agents")).toBeTruthy();
  expect(match("/API/agents")).toBe(false);
  expect(match("/Api/agents")).toBe(false);
});

/** Every address an Admin page had before it moved, including pages below it. */
it("leads every old Admin address to an existing page", async () => {
  const redirects = (await nextConfig.redirects?.()) ?? [];
  const routes = redirects.map((redirect) =>
    buildCustomRoute(
      "redirect",
      redirect,
      undefined,
      nextConfig.experimental?.caseSensitiveRoutes,
    ),
  );
  const moved = {
    "/users": "users",
    "/users/new": "users/new",
    "/users/usr_1": "users/[id]",
    "/members": "members",
    "/teams": "teams",
    "/providers": "providers",
    "/providers/new": "providers/new",
    "/providers/profiles": "providers/profiles",
    "/providers/prv_1": "providers/[id]",
    "/ceiling": "ceiling",
    "/ceiling/guardrails": "ceiling/guardrails",
    "/settings": "settings",
    "/workspace-secrets": "workspace-secrets",
    "/audit": "audit",
    "/audit/auth": "audit/auth",
    "/audit/config": "audit/config",
    "/reviews": "approvals",
  };
  for (const [from, page] of Object.entries(moved)) {
    const index = routes.findIndex((route) => route.match(from));
    const params = routes[index]?.match(from) as Record<string, string[]>;
    const rest = params?.path?.join("/");
    const target = redirects[index]?.destination.replace(
      "/:path*",
      rest ? `/${rest}` : "",
    );
    expect(target, from).toBe(
      `/admin/${page.replace("[id]", from.split("/").at(-1)!)}`,
    );
    const file = `./app/(admin)/admin/${page}/page.tsx`;
    expect(existsSync(new URL(file, import.meta.url)), file).toBe(true);
  }
  /** Run history stays a builder page. */
  expect(routes.some((route) => route.match("/audit/runs"))).toBe(false);
});
