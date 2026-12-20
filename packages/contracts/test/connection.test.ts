import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Connection } from "../src/connection"
import { Event } from "../src/event"
import { Id } from "../src/id"

const now = "2026-01-01T00:00:00.000Z"
const connectionID = "con_00000000-0000-7000-8000-000000000001"
const toolboxID = "tbx_00000000-0000-7000-8000-000000000001"
const userID = "usr_00000000-0000-7000-8000-000000000001"

const fingerprint: Connection.Fingerprint = {
  toolboxID,
  authSchemeID: "orders_oauth",
  type: "oauth2",
  hosts: ["api.orders.example.com"],
  scheme: "https",
  flow: "authorizationCode",
  authorizationUrl: "https://auth.example.com/authorize",
  tokenUrl: "https://auth.example.com/token",
  scopes: ["orders.read"],
  clientRegistrationID: "client_1",
}

const metadata: Connection.Metadata = {
  id: connectionID,
  toolboxID,
  authSchemeID: "orders_oauth",
  scope: "personal",
  status: "authorized",
  ownerID: userID,
  ownerName: "Ada",
  scopes: ["orders.read"],
  tokenExpiresAt: now,
  fingerprint,
  disabled: false,
  createdAt: now,
  updatedAt: now,
}

describe("Connection contracts", () => {
  test("connection IDs are prefixed UUIDv7 and validated", () => {
    expect(Id.prefixes.connection).toBe("con")
    expect(Id.Connection.safeParse(Id.create("connection")).success).toBe(true)
    expect(Id.Connection.safeParse(connectionID).success).toBe(true)
    expect(Id.Connection.safeParse(Id.create("toolbox")).success).toBe(false)
    expect(Id.Connection.safeParse("connection").success).toBe(false)
  })

  test("scope and status cover personal, shared, needs_authorization and authorized", () => {
    expect(Connection.Scope.parse("personal")).toBe("personal")
    expect(Connection.Scope.parse("shared")).toBe("shared")
    expect(Connection.Scope.safeParse("team").success).toBe(false)
    expect(Connection.Status.parse("needs_authorization")).toBe("needs_authorization")
    expect(Connection.Status.parse("authorized")).toBe("authorized")
    expect(Connection.Status.safeParse("connected").success).toBe(false)
  })

  test("metadata is strict and carries no token, secret, code or verifier fields", () => {
    const parsed = Connection.Metadata.parse(metadata)
    expect(parsed).toEqual(metadata)
    for (const field of ["accessToken", "refreshToken", "clientSecret", "code", "codeVerifier", "token", "secret"]) {
      expect(
        Connection.Metadata.safeParse({
          ...metadata,
          [field]: "must-not-leak",
        }).success,
      ).toBe(false)
    }
    expect(
      Connection.Metadata.safeParse({
        ...metadata,
        fingerprint: { ...fingerprint, hosts: ["*.orders.example.com"] },
      }).success,
    ).toBe(false)
    expect(
      Connection.Metadata.parse({
        ...metadata,
        ownerID: null,
        ownerName: null,
        scope: "shared",
        disabled: true,
      }).ownerID,
    ).toBeNull()
  })

  test("create and update inputs accept write-only credentials without returning them as responses", () => {
    expect(
      Connection.CreateInput.parse({
        toolboxID,
        authSchemeID: "orders_key",
        secret: "ORDERS_TOKEN",
      }),
    ).toEqual({ toolboxID, authSchemeID: "orders_key", scope: "personal", secret: "ORDERS_TOKEN" })
    expect(
      Connection.CreateInput.parse({
        toolboxID,
        authSchemeID: "orders_oauth",
        scope: "shared",
        clientID: "client_1",
        clientSecret: "client-secret-value",
      }),
    ).toMatchObject({ scope: "shared", clientID: "client_1" })
    expect(Connection.CreateInput.safeParse({ toolboxID, authSchemeID: "orders_key", secret: "lower" }).success).toBe(
      false,
    )
    expect(
      Connection.CreateInput.safeParse({ toolboxID, authSchemeID: "orders_key", secret: "ORDERS_TOKEN", token: "x" })
        .success,
    ).toBe(false)
    expect(Connection.UpdateInput.parse({ disabled: true })).toEqual({ disabled: true })
    expect(Connection.UpdateInput.parse({ clientSecret: "new-client-secret" })).toEqual({
      clientSecret: "new-client-secret",
    })
    expect(Connection.UpdateInput.safeParse({ clientSecret: "" }).success).toBe(false)
  })

  test("OAuth start returns an authorization URL and callback accepts provider query fields", () => {
    expect(
      Connection.OAuthStartInput.parse({
        toolboxID,
        authSchemeID: "orders_oauth",
        connectionID,
      }),
    ).toEqual({ toolboxID, authSchemeID: "orders_oauth", scope: "personal", connectionID })
    expect(
      Connection.OAuthStart.parse({ authorizationUrl: "https://auth.example.com/authorize?state=opaque" })
        .authorizationUrl,
    ).toBe("https://auth.example.com/authorize?state=opaque")
    expect(Connection.OAuthStart.safeParse({ authorizationUrl: "http://auth.example.com/authorize" }).success).toBe(
      false,
    )
    expect(
      Connection.OAuthCallbackQuery.parse({
        state: "state-value",
        code: "code-value",
      }),
    ).toEqual({ state: "state-value", code: "code-value" })
    expect(
      Connection.OAuthCallbackQuery.parse({
        state: "state-value",
        error: "access_denied",
        error_description: "The user denied access",
      }),
    ).toMatchObject({ error: "access_denied" })
    expect(Connection.OAuthCallbackQuery.safeParse({ state: "" }).success).toBe(false)
  })

  test("run connection.required pauses for one toolbox scheme and connection.resolved resumes it", () => {
    const base = { runID: "run_1", seq: 1, time: now }
    const request = {
      id: "creq_1",
      runID: "run_1",
      callID: "call_1",
      tool: "orders_get_order",
      toolboxID,
      toolbox: "orders",
      authSchemeID: "orders_oauth",
      arguments: "{}",
    }
    expect(Event.Info.parse({ ...base, type: "connection.required", request }).type).toBe("connection.required")
    const resolved = Event.Info.parse({
      ...base,
      seq: 2,
      type: "connection.resolved",
      requestID: "creq_1",
      callID: "call_1",
      outcome: "connected",
      connectionID,
    })
    expect(resolved).toMatchObject({ type: "connection.resolved", outcome: "connected" })
    expect(
      Event.Info.safeParse({
        ...base,
        type: "connection.resolved",
        requestID: "creq_1",
        callID: "call_1",
        outcome: "denied",
      }).success,
    ).toBe(false)
    expect(
      Event.Info.safeParse({
        ...base,
        type: "connection.required",
        request: { ...request, authSchemeID: "Bad Scheme" },
      }).success,
    ).toBe(false)
  })

  test("routes expose connection CRUD, OAuth start and callback", () => {
    expect(Api.routes.connection.list).toMatchObject({ method: "GET", path: "/api/connections" })
    expect(Api.routes.connection.create).toMatchObject({ method: "POST", path: "/api/connections" })
    expect(Api.routes.connection.get).toMatchObject({ method: "GET", path: "/api/connections/:connectionID" })
    expect(Api.routes.connection.update).toMatchObject({
      method: "PATCH",
      path: "/api/connections/:connectionID",
    })
    expect(Api.routes.connection.remove).toMatchObject({
      method: "DELETE",
      path: "/api/connections/:connectionID",
    })
    expect(Api.routes.connection.oauthStart).toMatchObject({
      method: "POST",
      path: "/api/connections/oauth/start",
    })
    expect(Api.routes.connection.oauthCallback).toMatchObject({
      method: "GET",
      path: "/api/connections/oauth/callback",
    })
    expect(Api.routes.connection.list.response).toBeDefined()
    expect(Api.routes.connection.create.body).toBe(Connection.CreateInput)
    expect(Api.routes.connection.update.body).toBe(Connection.UpdateInput)
    expect(Api.routes.connection.oauthStart.body).toBe(Connection.OAuthStartInput)
    expect(Api.routes.connection.oauthCallback.query).toBe(Connection.OAuthCallbackQuery)
    expect(Api.routes.connection.oauthCallback).not.toHaveProperty("response")
  })
})
