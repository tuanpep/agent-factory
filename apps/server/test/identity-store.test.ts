import { describe, expect, test } from "bun:test"

import { IdentityStore } from "@xone/builder/identity-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { Id } from "@xone/contracts/id"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"

const adapters: [string, boolean, () => Promise<{ store: IdentityStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = IdentityStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresIdentityStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`identity store links: ${name}`, () => {
    test("stores provider + subject links uniquely and returns them by subject", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "linked@example.test",
          name: "Linked",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        expect(await store.identity("okta", "sub-1")).toBeUndefined()
        await store.createIdentity({ provider: "okta", subject: "sub-1", userID: account.id })
        expect(await store.identity("okta", "sub-1")).toEqual({
          provider: "okta",
          subject: "sub-1",
          userID: account.id,
        })
        expect(await store.identity("other", "sub-1")).toBeUndefined()
        expect(await store.identity("okta", "sub-2")).toBeUndefined()
        await expect(store.createIdentity({ provider: "okta", subject: "sub-1", userID: account.id })).rejects.toThrow()
        await store.createIdentity({ provider: "okta", subject: "sub-2", userID: account.id })
        expect(await store.identity("okta", "sub-2")).toMatchObject({ userID: account.id })
        expect(await store.identitiesForUser(account.id)).toEqual([
          { provider: "okta", subject: "sub-1", userID: account.id },
          { provider: "okta", subject: "sub-2", userID: account.id },
        ])
        expect(await store.deleteIdentity("okta", "sub-1", Id.create("user"))).toBe(false)
        expect(await store.deleteIdentity("okta", "sub-1", account.id)).toBe(true)
        expect(await store.identity("okta", "sub-1")).toBeUndefined()
        expect(await store.identitiesForUser(account.id)).toEqual([
          { provider: "okta", subject: "sub-2", userID: account.id },
        ])
      } finally {
        await dispose()
      }
    })

    test("stores sealed MFA fields and identity audit events", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "mfa@example.test",
          name: "MFA",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        expect(await store.user(account.id)).toEqual(account)

        const updated = {
          ...account,
          mfa: {
            secret: "sealed-active",
            pendingSecret: "sealed-pending",
            recoveryCodes: ["hash-1", "hash-2"],
            lastUsedStep: 58_000_000,
          },
          updatedAt: "2026-01-02T00:00:00.000Z",
        }
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)

        const cleared = { ...account, updatedAt: "2026-01-03T00:00:00.000Z" }
        await store.updateUser(cleared)
        expect(await store.user(account.id)).toEqual(cleared)

        await store.recordAuthEvent({ userID: account.id, type: "mfa.enrolled", time: now })
        await store.recordAuthEvent({ userID: account.id, type: "passkey.registered", time: now, detail: "Laptop" })
        await store.recordAuthEvent({
          userID: account.id,
          type: "mfa.verify_failed",
          time: "2026-01-01T00:00:01.000Z",
          detail: "verify:invalid_code",
        })
        expect(await store.authEvents()).toEqual([
          { seq: 1, userID: account.id, type: "mfa.enrolled", time: now },
          { seq: 2, userID: account.id, type: "passkey.registered", time: now, detail: "Laptop" },
          {
            seq: 3,
            userID: account.id,
            type: "mfa.verify_failed",
            time: "2026-01-01T00:00:01.000Z",
            detail: "verify:invalid_code",
          },
        ])
      } finally {
        await dispose()
      }
    })

    test("stores multiple passkeys with their metadata and round-trips counter and lastUsedAt", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "passkeys@example.test",
          name: "Passkeys",
          role: "contributor" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        const first = {
          name: "Laptop",
          credentialID: "credential-one",
          publicKey: "public-key-one",
          counter: 0,
          transports: ["internal"],
          createdAt: now,
        }
        const second = {
          name: "Phone",
          credentialID: "credential-two",
          publicKey: "public-key-two",
          counter: 3,
          transports: ["hybrid", "usb"],
          createdAt: "2026-01-02T00:00:00.000Z",
          lastUsedAt: "2026-01-03T00:00:00.000Z",
        }
        const withPasskeys = {
          ...account,
          passkeys: [first, second],
          updatedAt: "2026-01-03T00:00:00.000Z",
        }
        await store.updateUser(withPasskeys)
        expect(await store.user(account.id)).toEqual(withPasskeys)

        const updated = {
          ...withPasskeys,
          passkeys: [{ ...first, counter: 1, lastUsedAt: "2026-01-04T00:00:00.000Z" }, second],
          updatedAt: "2026-01-04T00:00:00.000Z",
        }
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)

        const cleared = { ...account, updatedAt: "2026-01-05T00:00:00.000Z" }
        await store.updateUser(cleared)
        expect(await store.user(account.id)).toEqual(cleared)
      } finally {
        await dispose()
      }
    })

    test("stores service accounts and explicit run-as grants", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const user = {
          id: Id.create("user"),
          email: "owner@example.test",
          name: "Owner",
          role: "admin" as const,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        const service = {
          id: Id.create("user"),
          email: "service@service.invalid",
          name: "Service",
          role: "contributor" as const,
          passwordHash: null,
          disabled: false,
          service: true,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(user)
        await store.createUser(service)
        expect(await store.user(service.id)).toMatchObject({ id: service.id, service: true })
        expect(await store.user(user.id)).not.toHaveProperty("service")

        const grant = { userID: user.id, granteeID: service.id, createdAt: now }
        await store.createRunAsGrant(grant)
        await store.createRunAsGrant({ ...grant, createdAt: "2026-01-02T00:00:00.000Z" })
        expect(await store.hasRunAsGrant(user.id, service.id)).toBe(true)
        expect(await store.hasRunAsGrant(service.id, user.id)).toBe(false)
        expect(await store.listRunAsGrants(user.id)).toEqual([grant])
        expect(await store.listRunAsGrants(service.id)).toEqual([grant])
        expect(await store.listRunAsGrants()).toEqual([grant])
        expect(await store.deleteRunAsGrant(user.id, service.id)).toBe(true)
        expect(await store.deleteRunAsGrant(user.id, service.id)).toBe(false)
        expect(await store.hasRunAsGrant(user.id, service.id)).toBe(false)
      } finally {
        await dispose()
      }
    })

    async function withPerson() {
      const { store, dispose } = await open()
      const now = "2026-01-01T00:00:00.000Z"
      const account: IdentityStore.Account = {
        id: Id.create("user"),
        email: "person@example.test",
        name: "Person",
        role: "contributor",
        passwordHash: "",
        disabled: false,
        createdAt: now,
        updatedAt: now,
      }
      await store.createUser(account)
      await store.createSession({
        tokenHash: "session-a",
        userID: account.id,
        createdAt: now,
        expiresAt: "2026-02-01T00:00:00.000Z",
      })
      return { store, account, now, [Symbol.asyncDispose]: dispose }
    }

    test("a session keeps when its person last confirmed their identity", async () => {
      await using ctx = await withPerson()
      expect(await ctx.store.session("session-a")).not.toHaveProperty("authenticatedAt")
      const at = "2026-01-01T00:20:00.000Z"
      expect(await ctx.store.confirmSession("session-a", at)).toBe(true)
      expect(await ctx.store.confirmSession("session-unknown", at)).toBe(false)
      await ctx.store.touchSession("session-a", at, "2026-01-02T00:00:00.000Z")
      expect(await ctx.store.session("session-a")).toMatchObject({ authenticatedAt: at, createdAt: ctx.now })
      expect(await ctx.store.listSessionsForUser(ctx.account.id)).toMatchObject([{ authenticatedAt: at }])
    })

    test("an app's request is taken once, only by the person and session that made it", async () => {
      await using ctx = await withPerson()
      const request: IdentityStore.OAuthRequest = {
        id: Id.create("oauthRequest"),
        userID: ctx.account.id,
        sessionHash: "session-a",
        clientID: "https://app.example.test/client.json",
        clientName: "App",
        redirectURI: "http://127.0.0.1:4567/callback",
        codeChallenge: "c".repeat(43),
        resource: "https://studio.example.test/api/mcp",
        state: null,
        createdAt: ctx.now,
        expiresAt: "2026-01-01T00:10:00.000Z",
      }
      await ctx.store.createOAuthRequest(request)
      const mine = { id: request.id, userID: ctx.account.id, sessionHash: "session-a", now: ctx.now }
      expect(await ctx.store.takeOAuthRequest({ ...mine, userID: Id.create("user") })).toBeUndefined()
      expect(await ctx.store.takeOAuthRequest({ ...mine, sessionHash: "session-b" })).toBeUndefined()
      expect(await ctx.store.takeOAuthRequest({ ...mine, now: request.expiresAt })).toBeUndefined()
      const taken = await Promise.all([ctx.store.takeOAuthRequest(mine), ctx.store.takeOAuthRequest(mine)])
      expect(taken.filter(Boolean)).toEqual([request])

      await ctx.store.createOAuthRequest({ ...request, state: "xyz" })
      await ctx.store.updateUserAndRevokeSessions(ctx.account)
      expect(await ctx.store.takeOAuthRequest(mine)).toBeUndefined()
      await ctx.store.createOAuthRequest(request)
      await ctx.store.deleteExpiredOAuth(request.expiresAt)
      expect(await ctx.store.takeOAuthRequest(mine)).toBeUndefined()
    })
  })
})

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`identity store approver: ${name}`, () => {
    test("persists the approver duty beside the role", async () => {
      const { store, dispose } = await open()
      try {
        const now = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "pat@example.test",
          name: "Pat",
          role: "contributor" as const,
          approver: true,
          passwordHash: "",
          disabled: false,
          createdAt: now,
          updatedAt: now,
        }
        await store.createUser(account)
        expect((await store.user(account.id))?.approver).toBe(true)
        await store.updateUser({ ...account, approver: false, updatedAt: "2026-01-02T00:00:00.000Z" })
        expect((await store.user(account.id))?.approver).toBe(false)
      } finally {
        await dispose()
      }
    })
  })
})
