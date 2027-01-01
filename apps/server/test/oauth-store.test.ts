import { describe, expect, test } from "bun:test"

import { IdentityStore } from "@xone/builder/identity-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { Id } from "@xone/contracts/id"

import { OAuth } from "../src/auth/oauth"
import { Session } from "../src/auth/session"
import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"

const NOW = new Date("2026-01-01T00:00:00.000Z")
const later = (ms: number) => new Date(NOW.getTime() + ms)
const CLIENT = "https://app.example.test/client.json"
const RETURN = "http://127.0.0.1:4567/callback"
const RESOURCE = "https://studio.example.test/api/mcp"
/** Which clients are accepted is tested in oauth-client.test.ts. */
const ANY = async () => true
const VERIFIER = "v".repeat(43)
const CHALLENGE = new Bun.CryptoHasher("sha256").update(VERIFIER).digest("base64url")

/** Two connections to one store, as two servers have. The memory store has only one. */
const adapters: [string, boolean, () => Promise<{ stores: IdentityStore.Store[]; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = IdentityStore.memory()
      return { stores: [store, store], dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const stores = [await PostgresIdentityStore.open(database.url), await PostgresIdentityStore.open(database.url)]
      return {
        stores,
        dispose: async () => {
          await Promise.all(stores.map((store) => store.close()))
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`app sign-in: ${name}`, () => {
    async function setup() {
      const { stores, dispose } = await open()
      const [store, second] = stores as [IdentityStore.Store, IdentityStore.Store]
      const account: IdentityStore.Account = {
        id: Id.create("user"),
        email: "person@example.test",
        name: "Person",
        role: "contributor",
        passwordHash: "",
        disabled: false,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      }
      await store.createUser(account)
      const code = () =>
        OAuth.issueCode(
          store,
          {
            userID: account.id,
            clientID: CLIENT,
            clientName: "App",
            redirectURI: RETURN,
            codeChallenge: CHALLENGE,
            resource: RESOURCE,
            approvals: false,
          },
          NOW,
        )
      const request = (value: string) => ({
        code: value,
        clientID: CLIENT,
        redirectURI: RETURN,
        codeVerifier: VERIFIER,
      })
      const signIn = async () => (await OAuth.exchange(store, request(await code()), ANY, NOW))!
      const access = (token: string, now = NOW) => store.oauthAccess(Session.hashToken(token), now.toISOString())
      const types = async () => (await store.authEvents()).map((event) => event.type)
      return { store, second, account, code, request, signIn, access, types, [Symbol.asyncDispose]: dispose }
    }

    test("a client an admin added is kept until removed", async () => {
      await using ctx = await setup()
      const client = {
        id: Id.create("oauthClient"),
        name: "Desk app",
        redirectURIs: ["https://app.example.test/callback", "http://127.0.0.1/callback"],
        createdAt: NOW.toISOString(),
      }
      await ctx.store.createOAuthClient(client)
      expect(await ctx.second.oauthClient(client.id)).toEqual(client)
      expect(await ctx.second.listOAuthClients()).toEqual([client])
      expect(await ctx.store.deleteOAuthClient(client.id)).toBe(true)
      expect(await ctx.store.deleteOAuthClient(client.id)).toBe(false)
      expect(await ctx.second.oauthClient(client.id)).toBeUndefined()
    })

    test("a code becomes tokens for the approved grant", async () => {
      await using ctx = await setup()
      const issued = (await OAuth.exchange(
        ctx.store,
        { ...ctx.request(await ctx.code()), resource: RESOURCE },
        ANY,
        NOW,
      ))!
      expect(issued.accessToken).toMatch(/^xone_oat_[A-Za-z0-9_-]{43}$/)
      expect(issued.refreshToken).toMatch(/^xone_ort_[A-Za-z0-9_-]{43}$/)
      expect(issued.expiresInSeconds).toBe(3600)
      const grant = {
        id: issued.grant.id,
        userID: ctx.account.id,
        clientID: CLIENT,
        clientName: "App",
        redirectHost: "127.0.0.1:4567",
        resource: RESOURCE,
        scopes: ["mcp"],
        approvals: false,
        createdAt: NOW.toISOString(),
        expiresAt: later(OAuth.GRANT_MS).toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      }
      expect(await ctx.access(issued.accessToken)).toEqual(grant)
      expect(await ctx.store.listOAuthGrantsForUser(ctx.account.id)).toEqual([grant])
      expect(await ctx.access(issued.refreshToken)).toBeUndefined()
      expect(await ctx.access(issued.accessToken, later(OAuth.ACCESS_MS))).toBeUndefined()

      const events = await ctx.store.authEvents()
      expect(events).toMatchObject([{ userID: ctx.account.id, type: "oauth.granted" }])
      expect(JSON.parse(events[0]!.detail!)).toEqual({ grantID: grant.id, clientID: CLIENT, host: "127.0.0.1:4567" })
    })

    test("a wrong attempt uses the code up", async () => {
      await using ctx = await setup()
      for (const wrong of [
        { clientID: "https://other.example.test/client.json" },
        { redirectURI: `${RETURN}/` },
        { codeVerifier: "w".repeat(43) },
        { resource: "https://other.example.test/api/mcp" },
      ]) {
        const code = await ctx.code()
        expect(await OAuth.exchange(ctx.store, { ...ctx.request(code), ...wrong }, ANY, NOW)).toBeUndefined()
        expect(await OAuth.exchange(ctx.store, ctx.request(code), ANY, NOW)).toBeUndefined()
      }
      expect(await ctx.store.listOAuthGrantsForUser(ctx.account.id)).toEqual([])
      expect(await OAuth.exchange(ctx.store, ctx.request(await ctx.code()), ANY, later(OAuth.CODE_MS))).toBeUndefined()
      expect(await OAuth.exchange(ctx.store, ctx.request("xone_oac_unknown"), ANY, NOW)).toBeUndefined()
    })

    test("a second use of a code ends its grant", async () => {
      await using ctx = await setup()
      const code = await ctx.code()
      const issued = (await OAuth.exchange(ctx.store, ctx.request(code), ANY, NOW))!
      expect(await OAuth.exchange(ctx.store, ctx.request(code), ANY, NOW)).toBeUndefined()
      expect(await ctx.access(issued.accessToken)).toBeUndefined()
      expect(await ctx.types()).toEqual(["oauth.granted", "oauth.code_reused"])
    })

    test("two servers racing on one code: one wins, and the grant ends", async () => {
      await using ctx = await setup()
      const code = await ctx.code()
      const results = await Promise.all(
        [ctx.store, ctx.second].map((s) => OAuth.exchange(s, ctx.request(code), ANY, NOW)),
      )
      expect(results.filter(Boolean)).toHaveLength(1)
      expect(await ctx.access(results.find(Boolean)!.accessToken)).toBeUndefined()
      expect(await ctx.types()).toEqual(["oauth.granted", "oauth.code_reused"])
    })

    test("renewing replaces the refresh token, and using the old one ends the grant", async () => {
      await using ctx = await setup()
      const first = await ctx.signIn()
      const renew = (refreshToken: string, extra: object = {}, now = NOW) =>
        OAuth.refresh(ctx.store, { refreshToken, clientID: CLIENT, ...extra }, ANY, now)
      // Someone else's mistake does not cost the client its token.
      expect(await renew(first.refreshToken, { clientID: "https://other.example.test/client.json" })).toBeUndefined()
      expect(await renew(first.refreshToken, { resource: "https://other.example.test/api/mcp" })).toBeUndefined()
      expect(await renew(first.accessToken)).toBeUndefined()

      const next = (await renew(first.refreshToken))!
      expect(next.grant.id).toBe(first.grant.id)
      expect(await ctx.access(next.accessToken)).toMatchObject({ id: first.grant.id })
      expect(await ctx.types()).toEqual(["oauth.granted"])

      expect(await renew(first.refreshToken)).toBeUndefined()
      expect(await ctx.access(next.accessToken)).toBeUndefined()
      expect(await renew(next.refreshToken)).toBeUndefined()
      expect(await ctx.types()).toEqual(["oauth.granted", "oauth.refresh_reused"])
    })

    test("two servers racing on one refresh token: one wins, and the grant ends", async () => {
      await using ctx = await setup()
      const { refreshToken } = await ctx.signIn()
      const results = await Promise.all(
        [ctx.store, ctx.second].map((s) => OAuth.refresh(s, { refreshToken, clientID: CLIENT }, ANY, NOW)),
      )
      expect(results.filter(Boolean)).toHaveLength(1)
      expect(await ctx.access(results.find(Boolean)!.accessToken)).toBeUndefined()
    })

    test("a refresh token ends after 30 unused days, and nothing outlives the grant", async () => {
      await using ctx = await setup()
      const renew = (refreshToken: string, now: Date) =>
        OAuth.refresh(ctx.store, { refreshToken, clientID: CLIENT }, ANY, now)
      expect(await renew((await ctx.signIn()).refreshToken, later(OAuth.REFRESH_MS))).toBeUndefined()

      const day = 24 * 60 * 60 * 1000
      let token = (await ctx.signIn()).refreshToken
      for (const days of [29, 58, 87]) token = (await renew(token, later(days * day)))!.refreshToken
      const last = (await renew(token, later(OAuth.GRANT_MS - 60_000)))!
      expect(last.expiresInSeconds).toBe(60)
      expect(await renew(last.refreshToken, later(OAuth.GRANT_MS))).toBeUndefined()
      expect(await ctx.access(last.accessToken, later(OAuth.GRANT_MS))).toBeUndefined()
    })

    test("ending a person's sessions ends their grants and waiting codes", async () => {
      await using ctx = await setup()
      const first = await ctx.signIn()
      const waiting = await ctx.code()
      await ctx.store.updateUserAndRevokeSessions(ctx.account)
      expect(await ctx.access(first.accessToken)).toBeUndefined()
      expect(await OAuth.exchange(ctx.store, ctx.request(waiting), ANY, NOW)).toBeUndefined()
      expect(await ctx.types()).toEqual(["oauth.granted", "oauth.revoked"])

      const second = await ctx.signIn()
      await ctx.store.createAuthToken({
        id: Id.create("authToken"),
        userID: ctx.account.id,
        kind: "reset",
        tokenHash: "reset-digest",
        expiresAt: later(60_000).toISOString(),
        createdAt: NOW.toISOString(),
      })
      const reset = { tokenHash: "reset-digest", kind: "reset" as const, account: ctx.account, now: NOW.toISOString() }
      expect(await ctx.store.consumeAuthToken(reset)).toBe(true)
      expect(await ctx.access(second.accessToken)).toBeUndefined()

      const third = await ctx.signIn()
      await ctx.store.deleteUser(ctx.account.id)
      expect(await ctx.access(third.accessToken)).toBeUndefined()
      expect(await ctx.store.oauthGrant(third.grant.id)).toBeUndefined()
    })

    test("a person who is no longer active gets no tokens", async () => {
      await using ctx = await setup()
      const { refreshToken, accessToken } = await ctx.signIn()
      await ctx.store.updateUser({ ...ctx.account, disabled: true })
      expect(await OAuth.refresh(ctx.store, { refreshToken, clientID: CLIENT }, ANY, NOW)).toBeUndefined()
      expect(await ctx.access(accessToken)).toBeUndefined()
      expect(await OAuth.exchange(ctx.store, ctx.request(await ctx.code()), ANY, NOW)).toBeUndefined()
    })

    test("ending someone else's grant records which admin did it", async () => {
      await using ctx = await setup()
      const { grant } = await ctx.signIn()
      const adminID = Id.create("user")
      expect(await ctx.store.revokeOAuthGrant(grant.id, NOW.toISOString(), "admin", adminID)).toBe(true)
      const event = (await ctx.store.authEvents()).at(-1)!
      expect(event).toMatchObject({ type: "oauth.revoked", userID: ctx.account.id })
      expect(JSON.parse(event.detail!)).toEqual({
        grantID: grant.id,
        clientID: grant.clientID,
        host: grant.redirectHost,
        reason: "admin",
        actorID: adminID,
      })
    })

    test("a grant is revoked once, touched, and cleaned up when it expires", async () => {
      await using ctx = await setup()
      const { grant, accessToken } = await ctx.signIn()
      await ctx.store.touchOAuthGrant(grant.id, later(1000).toISOString())
      expect((await ctx.store.oauthGrant(grant.id))?.lastUsedAt).toBe(later(1000).toISOString())
      expect(await ctx.store.revokeOAuthGrant(grant.id, NOW.toISOString(), "person")).toBe(true)
      expect(await ctx.store.revokeOAuthGrant(grant.id, NOW.toISOString(), "person")).toBe(false)
      expect(await ctx.access(accessToken)).toBeUndefined()
      expect(await ctx.types()).toEqual(["oauth.granted", "oauth.revoked"])

      await ctx.store.deleteExpiredOAuth(later(OAuth.GRANT_MS - 1).toISOString())
      expect(await ctx.store.oauthGrant(grant.id)).toBeDefined()
      await ctx.store.deleteExpiredOAuth(later(OAuth.GRANT_MS).toISOString())
      expect(await ctx.store.oauthGrant(grant.id)).toBeUndefined()
    })

    test("no code or token reaches the records", async () => {
      await using ctx = await setup()
      const code = await ctx.code()
      const issued = (await OAuth.exchange(ctx.store, ctx.request(code), ANY, NOW))!
      await OAuth.exchange(ctx.store, ctx.request(code), ANY, NOW)
      const kept = JSON.stringify([
        await ctx.store.authEvents(),
        await ctx.store.listOAuthGrantsForUser(ctx.account.id),
      ])
      for (const value of [code, issued.accessToken, issued.refreshToken, VERIFIER, CHALLENGE]) {
        expect(kept).not.toContain(value)
        expect(kept).not.toContain(Session.hashToken(value))
      }
    })
  })
})

test("tokens are only for a public origin a client can trust", () => {
  expect(OAuth.resourceOf("https://studio.example.test/")).toBe("https://studio.example.test/api/mcp")
  expect(OAuth.resourceOf("http://localhost:3001")).toBe("http://localhost:3001/api/mcp")
  expect(OAuth.resourceOf("http://studio.example.test")).toBeUndefined()
  expect(OAuth.resourceOf("not a url")).toBeUndefined()
  expect(OAuth.resourceOf(undefined)).toBeUndefined()
})
