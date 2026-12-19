import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

import { proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

const call = (
  host: string,
  init: {
    method?: string;
    origin?: string;
    path?: string;
    cookie?: string;
  } = {},
) =>
  proxy(
    new NextRequest(`http://internal${init.path ?? "/api/agents"}`, {
      method: init.method,
      headers: {
        host,
        ...(init.origin ? { origin: init.origin } : {}),
        ...(init.cookie ? { cookie: init.cookie } : {}),
      },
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

it("redirects a page without a session cookie to login with a safe next path", async () => {
  const response = await call("localhost:3002", {
    path: "/agents?status=enabled",
  });
  expect(response.status).toBe(307);
  const location = new URL(response.headers.get("location") ?? "");
  expect(location.origin).toBe("http://internal");
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("next")).toBe("/agents?status=enabled");
});

it("drops an unsafe next target", async () => {
  const response = await call("localhost:3002", {
    path: "//evil.example/path",
  });
  expect(response.status).toBe(307);
  const location = new URL(response.headers.get("location") ?? "");
  expect(location.origin).toBe("http://internal");
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("next")).toBeNull();
});

it("leaves API calls, login and signed-in pages alone", async () => {
  expect((await call("localhost:3002")).status).toBe(200);
  expect((await call("localhost:3002", { path: "/login" })).status).toBe(200);
  expect(
    (
      await call("localhost:3002", {
        path: "/agents",
        cookie: "xone_session=token",
      })
    ).status,
  ).toBe(200);
});
