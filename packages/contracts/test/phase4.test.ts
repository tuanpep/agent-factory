import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Audit } from "../src/audit"
import { Auth } from "../src/auth"
import { Client } from "../src/client"
import { ErrorBody } from "../src/error"
import { Id } from "../src/id"
import { Secret } from "../src/secret"
import { Toolbox } from "../src/toolbox"
import { ToolboxReview } from "../src/toolbox-review"

const userID = Id.create("user")
const tokenID = Id.create("pat")
const authTokenID = Id.create("authToken")
const reviewID = Id.create("toolboxReview")
const toolboxID = Id.create("toolbox")

describe("Phase 4 contracts", () => {
  test("user and toolbox review IDs are prefixed and validated", () => {
    expect(Id.prefixes.user).toBe("usr")
    expect(Id.prefixes.toolboxReview).toBe("tbr")
    expect(Id.prefixes.pat).toBe("pat")
    expect(Id.prefixes.authToken).toBe("atk")
    expect(Id.User.safeParse(Id.create("user")).success).toBe(true)
    expect(Id.AuthToken.safeParse(authTokenID).success).toBe(true)
    expect(Id.AuthToken.safeParse(Id.create("user")).success).toBe(false)
    expect(Id.ToolboxReview.safeParse(Id.create("toolboxReview")).success).toBe(true)
    expect(Id.Token.safeParse(Id.create("pat")).success).toBe(true)
    expect(Id.Token.safeParse(Id.create("user")).success).toBe(false)
    expect(Id.User.safeParse(Id.create("toolbox")).success).toBe(false)
    expect(Id.ToolboxReview.safeParse(Id.create("user")).success).toBe(false)
  })

  test("auth schemas cover users, actors, login, creation, updates and passwords", () => {
    const now = "2026-01-01T00:00:00.000Z"
    const user = Auth.User.parse({
      id: userID,
      email: "a@example.com",
      name: "Ada",
      role: "admin",
      disabled: false,
      createdAt: now,
      updatedAt: now,
    })
    expect(Auth.Actor.parse({ id: userID, email: user.email, name: user.name, role: user.role }).role).toBe("admin")
    expect(Auth.Role.safeParse("owner").success).toBe(false)
    expect(Auth.LoginInput.safeParse({ email: "a@example.com", password: "x" }).success).toBe(true)
    expect(Auth.InviteUserInput.parse({ email: "a@example.com", name: "Ada", role: "contributor" })).toEqual({
      email: "a@example.com",
      name: "Ada",
      role: "contributor",
    })
    expect(Auth.InviteUserInput.safeParse({ email: "a@example.com", name: "Ada", role: "owner" }).success).toBe(false)
    expect(Auth.UpdateUserInput.parse({ disabled: true })).toEqual({ disabled: true })
    expect(Auth.PasswordInput.safeParse({ currentPassword: "a", newPassword: "short" }).success).toBe(false)
    expect(Auth.AcceptInviteInput.safeParse({ token: "t", password: "x".repeat(257) }).success).toBe(false)
    expect(Auth.AcceptInviteInput.safeParse({ token: "t", password: "x".repeat(256) }).success).toBe(true)
    expect(Auth.AcceptResetInput.safeParse({ token: "t", password: "short" }).success).toBe(false)
    expect(Auth.AcceptResetInput.safeParse({ token: "t", password: "long-enough-password" }).success).toBe(true)
    expect(Auth.ForgotPasswordInput.parse({ email: " a@example.com " })).toEqual({ email: "a@example.com" })
    expect(Auth.ForgotPasswordResult.parse({ ok: true })).toEqual({ ok: true })
    expect(
      Auth.IssuedLink.parse({ user, link: "http://example.test/accept-invite?token=t", expiresAt: now }).user.id,
    ).toBe(userID)
    expect(Auth.inviteLink("http://example.test/", "raw token")).toBe(
      "http://example.test/accept-invite?token=raw%20token",
    )
    expect(Auth.resetLink("http://example.test", "raw-token")).toBe(
      "http://example.test/reset-password?token=raw-token",
    )
    expect(Auth.Scope.safeParse("read").success).toBe(true)
    expect(Auth.Scope.safeParse("owner").success).toBe(false)
    expect(Auth.CreateTokenInput.safeParse({ name: "ci", scopes: ["read"] }).success).toBe(true)
    expect(Auth.CreateTokenInput.safeParse({ name: "ci", scopes: ["read"], expiresInDays: 366 }).success).toBe(false)
    expect(Auth.CreateTokenInput.safeParse({ name: "ci", scopes: ["read"], expiresInDays: 0 }).success).toBe(false)
    expect(Auth.CreateTokenInput.safeParse({ name: "ci", scopes: [] }).success).toBe(false)
    const token = Auth.Token.parse({
      id: tokenID,
      name: "ci",
      scopes: ["read"],
      expiresAt: now,
      createdAt: now,
      lastUsedAt: null,
    })
    expect(token.id).toBe(tokenID)
    expect(Auth.CreatedToken.parse({ ...token, token: "xone_pat_value" }).token).toBe("xone_pat_value")
  })

  test("secret names match toolbox secret references and carry write-only metadata", () => {
    expect(Secret.Name.safeParse("ORDERS_TOKEN").success).toBe(true)
    expect(Secret.Name.safeParse("lower").success).toBe(false)
    expect(Toolbox.SecretName.safeParse("ORDERS_TOKEN").success).toBe(true)
    expect(Secret.Metadata.parse({ name: "ORDERS_TOKEN", updatedAt: "2026-01-01T00:00:00.000Z" }).name).toBe(
      "ORDERS_TOKEN",
    )
    expect(Secret.PutInput.safeParse({ value: "" }).success).toBe(false)
    expect(Secret.PutInput.safeParse({ value: "short" }).success).toBe(false)
    expect(Secret.PutInput.safeParse({ value: "        " }).success).toBe(false)
    expect(Secret.PutInput.safeParse({ value: "valid\nvalue" }).success).toBe(false)
    expect(Secret.PutInput.safeParse({ value: "x".repeat(8193) }).success).toBe(false)
    expect(Secret.PutInput.parse({ value: "secret-value" })).toEqual({ value: "secret-value" })
  })

  test("toolbox review records, inputs and toolbox owner/review fields parse", () => {
    const now = "2026-01-01T00:00:00.000Z"
    expect(ToolboxReview.State.safeParse("superseded").success).toBe(true)
    const record = ToolboxReview.Record.parse({
      id: reviewID,
      toolboxID,
      version: 2,
      hash: "a".repeat(64),
      submitterID: userID,
      submitterName: "Ada",
      state: "pending",
      note: null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      createdAt: now,
      decidedAt: null,
    })
    expect(record.state).toBe("pending")
    expect(
      ToolboxReview.SubmitInput.parse({ note: " ready ", expectedDraftVersion: 2, expectedPublishedVersion: null }),
    ).toEqual({ note: "ready", expectedDraftVersion: 2, expectedPublishedVersion: null })
    expect(ToolboxReview.DecideInput.safeParse({ expectedDraftVersion: 0 }).success).toBe(false)
    expect(ToolboxReview.ListQuery.parse({ state: "rejected" })).toEqual({ state: "rejected" })
    expect(ToolboxReview.SubmitInput.safeParse({ note: "x".repeat(501), expectedDraftVersion: 1 }).success).toBe(false)
    const detail = Toolbox.Detail.parse({
      id: toolboxID,
      spec: { name: "orders", description: "", category: "common", prefix: "orders", enabled: true, sources: [] },
      draftVersion: 2,
      draftHash: "a".repeat(64),
      publishedVersion: null,
      publishedHash: null,
      publishedAt: null,
      lastTest: null,
      ownerID: userID,
      ownerName: "Ada",
      reviewState: "pending",
      review: record,
      createdAt: now,
      updatedAt: now,
    })
    expect(detail.review?.id).toBe(reviewID)
    expect(
      Toolbox.Summary.parse({
        id: toolboxID,
        name: "orders",
        description: "",
        category: "common",
        prefix: "orders",
        enabled: true,
        draftVersion: 2,
        publishedVersion: null,
        ownerID: userID,
        ownerName: "Ada",
        reviewState: "pending",
        updatedAt: now,
      }).ownerID,
    ).toBe(userID)
  })

  test("audit contracts type call records and coerce query limits", () => {
    expect(Audit.Approval.safeParse("none").success).toBe(true)
    expect(Audit.Approval.safeParse("asked").success).toBe(false)
    const call = Audit.Call.parse({
      runID: "run_1",
      seq: 3,
      time: "2026-01-01T00:00:00.000Z",
      callID: "c1",
      tool: "orders_get_order",
      toolboxID,
      toolboxVersion: 2,
      definitionHash: "a".repeat(64),
      targets: ["api.example.com"],
      approval: "allowed",
      outcome: "ok",
      durationMs: 12,
    })
    expect(call).not.toHaveProperty("output")
    expect(
      Audit.Export.parse({ generatedAt: "2026-01-01T00:00:00.000Z", items: [call], truncated: false }).items,
    ).toHaveLength(1)
    expect(Audit.Query.parse({ from: "2026-01-01T00:00:00.000Z", limit: "50" })).toEqual({
      from: "2026-01-01T00:00:00.000Z",
      limit: 50,
    })
    expect(Audit.Query.safeParse({ limit: "0" }).success).toBe(false)
    expect(Audit.Query.safeParse({ limit: "10001" }).success).toBe(false)
    expect(ErrorBody.Info.parse({ error: { code: "unauthorized", message: "login" } }).error.code).toBe("unauthorized")
  })

  test("routes expose auth, tokens, users, secrets, reviews and audit under /api", () => {
    expect(Api.routes.auth.me).toMatchObject({ method: "GET", path: "/api/auth/me" })
    expect(Api.routes.auth.login).toMatchObject({ method: "POST", path: "/api/auth/login" })
    expect("token" in Api.routes.auth).toBe(false)
    expect(Api.routes.auth.logout).toMatchObject({ method: "POST", path: "/api/auth/logout" })
    expect(Api.routes.auth.password).toMatchObject({ method: "POST", path: "/api/auth/password" })
    expect(Api.routes.auth.forgotPassword).toMatchObject({ method: "POST", path: "/api/auth/forgot-password" })
    expect(Api.routes.auth.acceptInvite).toMatchObject({ method: "POST", path: "/api/auth/invite/accept" })
    expect(Api.routes.auth.acceptReset).toMatchObject({ method: "POST", path: "/api/auth/reset/accept" })
    expect(Api.routes.token.list).toMatchObject({ method: "GET", path: "/api/tokens" })
    expect(Api.routes.token.create).toMatchObject({ method: "POST", path: "/api/tokens" })
    expect(Api.routes.token.revoke).toMatchObject({ method: "DELETE", path: "/api/tokens/:tokenID" })
    expect(Api.routes.user.list).toMatchObject({ method: "GET", path: "/api/users" })
    expect(Api.routes.user.invite).toMatchObject({ method: "POST", path: "/api/users/invite" })
    expect(Api.routes.user.update).toMatchObject({ method: "PATCH", path: "/api/users/:userID" })
    expect(Api.routes.user.resetLink).toMatchObject({ method: "POST", path: "/api/users/:userID/reset-link" })
    expect(Api.routes.secret.list).toMatchObject({ method: "GET", path: "/api/secrets" })
    expect(Api.routes.secret.put).toMatchObject({ method: "PUT", path: "/api/secrets/:name" })
    expect(Api.routes.secret.remove).toMatchObject({ method: "DELETE", path: "/api/secrets/:name" })
    expect(Api.routes.toolbox.submit).toMatchObject({ method: "POST", path: "/api/toolboxes/:toolboxID/submit" })
    expect(Api.routes.toolbox.reviews).toMatchObject({ method: "GET", path: "/api/toolboxes/:toolboxID/reviews" })
    expect(Api.routes.toolbox.approve).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/reviews/:reviewID/approve",
    })
    expect(Api.routes.toolbox.reject).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/reviews/:reviewID/reject",
    })
    expect(Api.routes.review.queue).toMatchObject({ method: "GET", path: "/api/toolbox-reviews" })
    expect(Api.routes.audit.toolboxCalls).toMatchObject({ method: "GET", path: "/api/audit/toolbox-calls" })
  })

  test("client sends the bearer token and exposes the new route methods", async () => {
    const requests: { method: string; url: string; authorization: string | null; body: string | null }[] = []
    const now = "2026-01-01T00:00:00.000Z"
    const user = {
      id: userID,
      email: "a@example.com",
      name: "Ada",
      role: "admin",
      disabled: false,
      createdAt: now,
      updatedAt: now,
    }
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      const headers = new Headers(init?.headers)
      requests.push({
        method: init?.method ?? "GET",
        url: url.href,
        authorization: headers.get("authorization"),
        body: typeof init?.body === "string" ? init.body : null,
      })
      if (url.pathname === "/api/auth/me") return Response.json({ ...user, installRole: user.role, workspaces: [] })
      if (url.pathname === "/api/secrets/ORDERS_TOKEN") return Response.json({ name: "ORDERS_TOKEN", updatedAt: now })
      if (url.pathname === "/api/tokens" && init?.method === "POST")
        return Response.json({
          id: tokenID,
          name: "ci",
          scopes: ["read"],
          expiresAt: now,
          createdAt: now,
          lastUsedAt: null,
          token: "xone_pat_abc",
        })
      if (url.pathname === "/api/tokens")
        return Response.json([
          { id: tokenID, name: "ci", scopes: ["read"], expiresAt: now, createdAt: now, lastUsedAt: null },
        ])
      if (url.pathname === `/api/tokens/${tokenID}` && init?.method === "DELETE")
        return new Response(null, { status: 204 })
      if (url.pathname === "/api/toolbox-reviews") return Response.json([])
      if (url.pathname === "/api/audit/toolbox-calls")
        return Response.json({ generatedAt: now, items: [], truncated: false })
      if (url.pathname === "/api/auth/logout") return new Response(null, { status: 204 })
      return Response.json({})
    }) as typeof globalThis.fetch
    const client = Client.create({ baseUrl: "http://test.local", fetch, token: "token-123" })
    expect((await client.auth.me()).id).toBe(userID)
    expect((await client.token.list()).map((token) => token.id)).toEqual([tokenID])
    expect(await client.token.create({ name: "ci", scopes: ["read"] })).toMatchObject({ token: "xone_pat_abc" })
    await client.token.revoke(tokenID)
    expect(await client.secret.put("ORDERS_TOKEN", { value: "secret-value" })).toMatchObject({ name: "ORDERS_TOKEN" })
    expect(await client.review.queue({ state: "pending" })).toEqual([])
    expect((await client.audit.toolboxCalls({ limit: 5, toolboxID })).truncated).toBe(false)
    await client.auth.logout()
    expect(requests.every((request) => request.authorization === "Bearer token-123")).toBe(true)
    expect(requests.find((request) => request.url.includes("/api/secrets/ORDERS_TOKEN"))?.method).toBe("PUT")
    expect(requests.filter((request) => request.url.endsWith("/api/tokens")).map((request) => request.method)).toEqual([
      "GET",
      "POST",
    ])
    expect(requests.find((request) => request.url.endsWith(`/api/tokens/${tokenID}`))?.method).toBe("DELETE")
    expect(requests.find((request) => request.url.includes("/api/toolbox-reviews"))?.url).toContain("state=pending")
    expect(requests.find((request) => request.url.includes("/api/audit/toolbox-calls"))?.url).toContain("limit=5")
    expect(requests.find((request) => request.url.endsWith("/api/auth/logout"))?.method).toBe("POST")
  })
})
