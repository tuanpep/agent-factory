import { describe, expect, test } from "bun:test"

import { Session } from "../../../apps/server/src/auth/session"
import { IdentityStore } from "../src/identity-store"

describe("Session.create metadata", () => {
  test("records created/last-seen/idle times and null metadata without request details", async () => {
    const identity = IdentityStore.memory()
    const now = new Date("2026-01-01T00:00:00.000Z")
    const created = await Session.create(identity, "usr_0123456789abcdef", now)
    const stored = await identity.session(created.tokenHash)
    expect(stored).toEqual({
      tokenHash: created.tokenHash,
      userID: "usr_0123456789abcdef",
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + Session.MAX_AGE_SECONDS * 1000).toISOString(),
      idleExpiresAt: new Date(now.getTime() + Session.IDLE_TIMEOUT_SECONDS * 1000).toISOString(),
      ip: null,
      userAgent: null,
    })
  })

  test("uses the socket address and truncates the user agent by default, ignoring X-Forwarded-For", async () => {
    const identity = IdentityStore.memory()
    const now = new Date("2026-01-01T00:00:00.000Z")
    const request = new Request("http://127.0.0.1/api/auth/login", {
      headers: {
        "x-forwarded-for": "203.0.113.9, 10.0.0.1",
        "user-agent": `LongAgent/${"x".repeat(300)}`,
      },
    })
    const created = await Session.create(identity, "usr_0123456789abcdef", now, request, {
      remoteAddress: "127.0.0.1",
    })
    const stored = await identity.session(created.tokenHash)
    expect(stored?.ip).toBe("127.0.0.1")
    expect(stored?.userAgent).toHaveLength(256)
    expect(stored?.userAgent?.startsWith("LongAgent/")).toBe(true)
  })

  test("uses the first X-Forwarded-For address only when the proxy is trusted", async () => {
    const identity = IdentityStore.memory()
    const now = new Date("2026-01-01T00:00:00.000Z")
    const request = new Request("http://127.0.0.1/api/auth/login", {
      headers: { "x-forwarded-for": " 203.0.113.9 , 10.0.0.1", "user-agent": "Agent/2" },
    })
    const created = await Session.create(identity, "usr_0123456789abcdef", now, {
      request,
      remoteAddress: "127.0.0.1",
      trustedProxy: true,
    })
    const stored = await identity.session(created.tokenHash)
    expect(stored?.ip).toBe("203.0.113.9")
    expect(stored?.userAgent).toBe("Agent/2")

    const fallback = await Session.create(identity, "usr_0123456789abcdef", now, {
      request: new Request("http://127.0.0.1/api/auth/login"),
      remoteAddress: "127.0.0.1",
      trustedProxy: true,
    })
    expect((await identity.session(fallback.tokenHash))?.ip).toBe("127.0.0.1")

    const untrusted = await Session.create(identity, "usr_0123456789abcdef", now, {
      request: new Request("http://127.0.0.1/api/auth/login", { headers: { "x-forwarded-for": "203.0.113.9" } }),
      remoteAddress: "127.0.0.1",
    })
    expect((await identity.session(untrusted.tokenHash))?.ip).toBe("127.0.0.1")
  })
})
