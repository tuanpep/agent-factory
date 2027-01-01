import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import nextConfig from "./next.config";
import { isAllowed } from "./lib/api-access";
import { proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

const call = (host: string, init: { method?: string; origin?: string } = {}) =>
  proxy(
    new NextRequest("http://internal/api/runs", {
      method: init.method,
      headers: { host, ...(init.origin ? { origin: init.origin } : {}) },
    }),
  );

it("lets local hosts through and refuses a rebound name", async () => {
  expect((await call("localhost:3000")).status).toBe(200);
  expect((await call("127.0.0.1:3000")).status).toBe(200);
  const refused = await call("rebind.example:3000");
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: { code: "forbidden" } });
});

it("refuses a cross-site write but not a read", async () => {
  const origin = "https://evil.example";
  expect(
    (await call("localhost:3000", { method: "POST", origin })).status,
  ).toBe(403);
  expect((await call("localhost:3000", { method: "GET", origin })).status).toBe(
    200,
  );
  expect(
    (
      await call("localhost:3000", {
        method: "POST",
        origin: "http://localhost:3000",
      })
    ).status,
  ).toBe(200);
});

it("takes the allowed hosts from XONE_ALLOWED_HOSTS", async () => {
  vi.stubEnv("XONE_ALLOWED_HOSTS", "chat.internal");
  expect((await call("chat.internal")).status).toBe(200);
  expect((await call("localhost:3000")).status).toBe(403);
});

const page = (path = "/agents") =>
  proxy(new NextRequest(`http://localhost:3000${path}`));

it("sends a fresh nonce CSP with strict-dynamic on page responses", async () => {
  const first = page();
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
  expect(page().headers.get("content-security-policy")).not.toBe(policy);
});

it("allows eval only in development", async () => {
  expect(page().headers.get("content-security-policy")).not.toContain(
    "'unsafe-eval'",
  );
  vi.stubEnv("NODE_ENV", "development");
  expect(page().headers.get("content-security-policy")).toContain(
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
  expect(match("/api/runs")).toBeTruthy();
  expect(match("/API/runs")).toBe(false);
  expect(match("/Api/runs")).toBe(false);
});

it("forwards reading and editing a conversation's task list", () => {
  expect(isAllowed("GET", "/api/sessions/ses_1/tasks")).toBe(true);
  expect(isAllowed("PUT", "/api/sessions/ses_1/tasks")).toBe(true);
  expect(isAllowed("DELETE", "/api/sessions/ses_1/tasks")).toBe(false);
});

it("lets a page frame only itself and the configured apps origin", () => {
  const policy = () =>
    proxy(new NextRequest("http://localhost:3000/")).headers.get(
      "content-security-policy",
    )!;
  expect(policy()).not.toContain("frame-src");
  vi.stubEnv("XONE_APPS_ORIGIN", "https://apps.example.net/any; script-src *");
  expect(policy()).toContain("frame-src 'self' https://apps.example.net");
  expect(policy()).not.toContain("script-src *");
});
