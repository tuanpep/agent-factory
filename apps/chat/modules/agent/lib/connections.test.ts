// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { isAllowed } from "../../../lib/api-access";
import { ConnectFlow } from "@xone/contracts/connect-flow";

const request = {
  toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
  toolbox: "Orders",
  authSchemeID: "orders_auth",
};

const metadata = {
  id: "con_00000000-0000-7000-8000-000000000001",
  toolboxID: request.toolboxID,
  authSchemeID: request.authSchemeID,
  scope: "personal",
  status: "authorized",
  ownerID: "usr_00000000-0000-7000-8000-000000000002",
  ownerName: "Alice",
  scopes: [],
  tokenExpiresAt: null,
  fingerprint: {
    toolboxID: request.toolboxID,
    authSchemeID: request.authSchemeID,
    type: "bearer",
    hosts: ["api.example.com"],
    scheme: "https",
    flow: null,
    authorizationUrl: null,
    tokenUrl: null,
    scopes: [],
    clientRegistrationID: null,
  },
  disabled: false,
  createdAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
};

afterEach(() => vi.unstubAllGlobals());

function calls(fetch: ReturnType<typeof vi.fn>) {
  return fetch.mock.calls.map(([path, init]) => ({
    path,
    method: (init as RequestInit | undefined)?.method,
    body:
      init && "body" in init && typeof init.body === "string"
        ? JSON.parse(init.body)
        : undefined,
  }));
}

describe("connection helpers", () => {
  it("names a per-user secret scoped to the toolbox and auth scheme", () => {
    expect(ConnectFlow.secretName(request)).toBe(
      "XONE_CONN_TBX_00000000_0000_7000_8000_000000000001_ORDERS_AUTH",
    );
  });

  it("starts an authorization-code OAuth attempt and returns the provider URL", async () => {
    const fetch = vi.fn(async () =>
      Response.json({ authorizationUrl: "https://auth.example.com/start" }),
    );
    vi.stubGlobal("fetch", fetch);

    expect(await ConnectFlow.startOAuth(request)).toBe(
      "https://auth.example.com/start",
    );
    expect(calls(fetch)[0]).toMatchObject({
      path: "/api/connections/oauth/start",
      method: "POST",
      body: {
        toolboxID: request.toolboxID,
        authSchemeID: request.authSchemeID,
        scope: "personal",
      },
    });
  });

  it("recognizes a non-OAuth scheme answer", async () => {
    const cause = new ConnectFlow.RequestError(
      400,
      "authSchemeID: OAuth start needs an authorization-code auth scheme",
    );
    expect(ConnectFlow.isOAuthUnsupported(cause)).toBe(true);
    expect(
      ConnectFlow.isOAuthUnsupported(new ConnectFlow.RequestError(500, "down")),
    ).toBe(false);
  });

  it("stores the credential secret and creates a personal connection", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ name: "X" }))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json(metadata));
    vi.stubGlobal("fetch", fetch);

    expect(
      await ConnectFlow.saveSecret(request, "orders-secret-value"),
    ).toEqual(metadata);
    const seen = calls(fetch);
    expect(seen[0]).toMatchObject({
      path: `/api/secrets/${encodeURIComponent(ConnectFlow.secretName(request))}`,
      method: "PUT",
      body: { value: "orders-secret-value" },
    });
    expect(seen[1]).toMatchObject({
      path: "/api/connections",
      method: undefined,
    });
    expect(seen[2]).toMatchObject({
      path: "/api/connections",
      method: "POST",
      body: {
        toolboxID: request.toolboxID,
        authSchemeID: request.authSchemeID,
        scope: "personal",
        secret: ConnectFlow.secretName(request),
      },
    });
  });

  it("updates an existing personal connection instead of creating another", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ name: "X" }))
      .mockResolvedValueOnce(Response.json([metadata]))
      .mockResolvedValueOnce(Response.json(metadata));
    vi.stubGlobal("fetch", fetch);

    expect(
      await ConnectFlow.saveSecret(request, "orders-secret-value"),
    ).toEqual(metadata);
    expect(calls(fetch)[2]).toMatchObject({
      path: `/api/connections/${metadata.id}`,
      method: "PATCH",
      body: { secret: ConnectFlow.secretName(request) },
    });
  });
});

describe("Chat connection route access", () => {
  it("forwards the connection calls the Connect card makes", () => {
    expect(isAllowed("GET", "/api/connections")).toBe(true);
    expect(isAllowed("POST", "/api/connections")).toBe(true);
    expect(isAllowed("PATCH", "/api/connections/con_1-a")).toBe(true);
    expect(isAllowed("POST", "/api/connections/oauth/start")).toBe(true);
    expect(isAllowed("PUT", "/api/secrets/ORDERS_TOKEN")).toBe(true);
  });

  it("keeps route access to the listed connection operations", () => {
    expect(isAllowed("DELETE", "/api/connections/con_1-a")).toBe(false);
    expect(isAllowed("GET", "/api/connections/oauth/callback")).toBe(false);
    expect(isAllowed("PUT", "/api/toolboxes/tbx_1")).toBe(false);
  });
});
