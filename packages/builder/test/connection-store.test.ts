import { describe, expect, test } from "bun:test"

import { Connection } from "@xone/contracts/connection"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { ConnectionStore } from "../src/connection-store"
import { PostgresConnectionStore } from "../src/connection-store/postgres"
import { Revision } from "../src/revision"
import { SecretBox } from "../src/secret-box"

const KEY = Buffer.alloc(32, 7).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const now = "2026-01-01T00:00:00.000Z"

function fingerprint(overrides: Partial<Connection.Fingerprint> = {}): Connection.Fingerprint {
  return {
    toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
    authSchemeID: "orders_key",
    type: "apiKey",
    hosts: ["api.example.com"],
    scheme: "https",
    flow: null,
    authorizationUrl: null,
    tokenUrl: null,
    scopes: [],
    clientRegistrationID: null,
    ...overrides,
  }
}

function apiKeyRecord(overrides: Partial<ConnectionStore.Record> = {}): ConnectionStore.Record {
  const id = Id.create("connection")
  const ownerID = Id.create("user")
  return {
    id,
    toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
    authSchemeID: "orders_key",
    scope: "personal",
    status: "authorized",
    ownerID,
    secretOwnerID: ownerID,
    envFallback: false,
    secret: "ORDERS_TOKEN",
    clientID: null,
    sealed: { clientSecret: null, accessToken: null, refreshToken: null },
    scopes: [],
    tokenExpiresAt: null,
    fingerprint: fingerprint(),
    disabled: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

test("sealed connection values bind the connection, owner and field as AAD", async () => {
  const box = await SecretBox.create(KEYRING)
  const ownerID = Id.create("user")
  const record = { id: Id.create("connection"), ownerID }
  const sealed = await ConnectionStore.seal(box, record, "accessToken", "access-token-value")
  expect(await ConnectionStore.open(box, record, "accessToken", sealed)).toBe("access-token-value")
  await expect(
    ConnectionStore.open(box, { id: Id.create("connection"), ownerID }, "accessToken", sealed),
  ).rejects.toThrow()
  await expect(ConnectionStore.open(box, { id: record.id, ownerID: null }, "accessToken", sealed)).rejects.toThrow()
  await expect(ConnectionStore.open(box, record, "refreshToken", sealed)).rejects.toThrow()
})

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL connection store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: ConnectionStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = ConnectionStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresConnectionStore.open(database.url)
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
  describe.skipIf(skip)(`connection store: ${name}`, () => {
    test("stores secret references and shared ownership metadata and finds them by scheme", async () => {
      const { store, dispose } = await open()
      try {
        const box = await SecretBox.create(KEYRING)
        const personal = apiKeyRecord()
        const versionOwner = Id.create("user")
        const shared = apiKeyRecord({
          scope: "shared",
          ownerID: null,
          secretOwnerID: versionOwner,
          envFallback: true,
          secret: "SHARED_TOKEN",
        })
        const created = await store.create(personal)
        expect(created.revision).toBe(1)
        await store.create(shared)
        const agentOwner = Id.create("user")
        const agent = apiKeyRecord({
          scope: "agent",
          ownerID: agentOwner,
          secretOwnerID: versionOwner,
          secret: "AGENT_TOKEN",
        })
        await store.create(agent)

        const all = await store.list()
        expect(all.map((record) => record.id)).toEqual([personal.id, shared.id, agent.id].sort())
        expect(
          await store.find({
            toolboxID: agent.toolboxID,
            authSchemeID: agent.authSchemeID,
            scope: "agent",
            ownerID: agentOwner,
          }),
        ).toEqual(agent)
        expect(await store.get(personal.id)).toEqual(personal)
        expect(await store.get(Id.create("connection"))).toBeUndefined()

        expect(
          await store.find({
            toolboxID: personal.toolboxID,
            authSchemeID: personal.authSchemeID,
            scope: "personal",
            ownerID: personal.ownerID,
          }),
        ).toEqual(personal)
        expect(
          await store.find({ toolboxID: personal.toolboxID, authSchemeID: "other", scope: "personal" }),
        ).toBeUndefined()
        const foundShared = await store.find({
          toolboxID: shared.toolboxID,
          authSchemeID: shared.authSchemeID,
          scope: "shared",
          ownerID: null,
        })
        expect(foundShared).toEqual(shared)
        expect(foundShared?.secretOwnerID).toBe(versionOwner)
        expect(foundShared?.envFallback).toBe(true)
        expect((await store.list({ scope: "shared" })).map((record) => record.id)).toEqual([shared.id])
        expect((await store.list({ ownerID: personal.ownerID })).map((record) => record.id)).toEqual([personal.id])

        const entries = await store.entries()
        expect(entries.find((entry) => entry.value.id === personal.id)).toEqual({ value: personal, revision: 1 })

        const oauthBase = apiKeyRecord({
          authSchemeID: "orders_oauth",
          status: "needs_authorization",
          secret: null,
          clientID: "client_1",
          fingerprint: fingerprint({
            authSchemeID: "orders_oauth",
            type: "oauth2",
            flow: "authorizationCode",
            authorizationUrl: "https://auth.example.com/authorize",
            tokenUrl: "https://auth.example.com/token",
            scopes: ["orders.read"],
            clientRegistrationID: "client_1",
          }),
          scopes: ["orders.read"],
          tokenExpiresAt: now,
        })
        const oauth: ConnectionStore.Record = {
          ...oauthBase,
          sealed: {
            clientSecret: await ConnectionStore.seal(box, oauthBase, "clientSecret", "client-secret-value"),
            accessToken: null,
            refreshToken: null,
          },
        }
        await store.create(oauth)
        const storedOAuth = await store.get(oauth.id)
        expect(storedOAuth).toEqual(oauth)
        expect(await ConnectionStore.open(box, storedOAuth!, "clientSecret", storedOAuth!.sealed.clientSecret!)).toBe(
          "client-secret-value",
        )

        expect(await store.remove(personal.id)).toBe(true)
        expect(await store.remove(personal.id)).toBe(false)
        expect(await store.get(personal.id)).toBeUndefined()
      } finally {
        await dispose()
      }
    })

    test("holds one connection per toolbox, scheme, scope and owner", async () => {
      const { store, dispose } = await open()
      try {
        const shared = { scope: "shared" as const, ownerID: null }
        const personal = apiKeyRecord()
        await store.create(apiKeyRecord(shared))
        await store.create(personal)
        for (const again of [shared, { ownerID: personal.ownerID }])
          await expect(store.create(apiKeyRecord(again))).rejects.toBeInstanceOf(Revision.ConflictError)
        await store.create(apiKeyRecord())
        expect(await store.list()).toHaveLength(3)
      } finally {
        await dispose()
      }
    })

    test("updates with compare-and-swap revision and keeps rotated tokens", async () => {
      const { store, dispose } = await open()
      try {
        const box = await SecretBox.create(KEYRING)
        const record = apiKeyRecord({
          status: "authorized",
          fingerprint: fingerprint({
            type: "oauth2",
            flow: "clientCredentials",
            tokenUrl: "https://auth.example.com/token",
          }),
        })
        const accessToken = await ConnectionStore.seal(box, record, "accessToken", "first-access-token")
        const refreshToken = await ConnectionStore.seal(box, record, "refreshToken", "first-refresh-token")
        await store.create({ ...record, sealed: { clientSecret: null, accessToken, refreshToken } })

        const rotatedAccess = await ConnectionStore.seal(box, record, "accessToken", "second-access-token")
        const rotatedRefresh = await ConnectionStore.seal(box, record, "refreshToken", "second-refresh-token")
        const later = new Date(Date.parse(now) + 1000).toISOString()
        const updated = await store.update(
          {
            ...record,
            updatedAt: later,
            sealed: { clientSecret: null, accessToken: rotatedAccess, refreshToken: rotatedRefresh },
          },
          1,
        )
        expect(updated.revision).toBe(2)
        const reloaded = await store.get(record.id)
        expect(reloaded).toMatchObject({ updatedAt: later, sealed: updated.value.sealed })
        expect(await ConnectionStore.open(box, reloaded!, "accessToken", reloaded!.sealed.accessToken!)).toBe(
          "second-access-token",
        )
        expect(await ConnectionStore.open(box, reloaded!, "refreshToken", reloaded!.sealed.refreshToken!)).toBe(
          "second-refresh-token",
        )

        const stale = await store.update({ ...record, disabled: true }, 1).catch((cause: unknown) => cause)
        expect(stale).toBeInstanceOf(Revision.ConflictError)
        expect((stale as Revision.ConflictError).current).toEqual({ value: reloaded, revision: 2 })
        expect((await store.get(record.id))?.disabled).toBe(false)

        const disabled = await store.update({ ...reloaded!, disabled: true, updatedAt: later }, 2)
        expect(disabled.revision).toBe(3)
        expect((await store.get(record.id))?.disabled).toBe(true)
        await expect(store.update(record, 1)).rejects.toBeInstanceOf(Revision.ConflictError)
      } finally {
        await dispose()
      }
    })
  })
})
