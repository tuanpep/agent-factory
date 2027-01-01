import { SQL } from "bun"
import { describe, expect, test } from "bun:test"

import { Migrations } from "@xone/agent/store/migrations"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { ChannelStore } from "../src/channel-store"
import { PostgresChannelStore } from "../src/channel-store/postgres"
import { ConnectionStore } from "../src/connection-store"
import { PostgresConnectionStore } from "../src/connection-store/postgres"
import { IdentityStore } from "../src/identity-store"
import { PostgresIdentityStore } from "../src/identity-store/postgres"
import { ProviderStore } from "../src/provider-store"
import { PostgresProviderStore } from "../src/provider-store/postgres"
import { PushStore } from "../src/push-store"
import { PostgresPushStore } from "../src/push-store/postgres"
import { Rewrap } from "../src/rewrap"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { PostgresSecretStore } from "../src/secret-store/postgres"

/** Sealed by the release before the second format, with the bytes 0 to 31 as its key. */
const VECTOR: SecretBox.Sealed = {
  keyID: "old",
  alg: "AES-256-GCM",
  nonce: "WooRoss5UCABBOuI",
  ciphertext: "974slgAB4mphYRUNm1WcPq13wIt0ksL5M0KEf/WPT5FhXNQywWoeBUgR",
}
const VECTOR_KEY = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString("base64")

const randomKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")
const OLD = randomKey()
const NEW = randomKey()
const now = "2026-01-01T00:00:00.000Z"
const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL re-wrap tests: XONE_TEST_DATABASE_URL is not set")

/** What the first format wrote: owner and name bound, but not what the value is for. */
async function sealV1(ownerID: string, name: string, plaintext: string): Promise<SecretBox.Sealed> {
  const key = await crypto.subtle.importKey("raw", Buffer.from(OLD, "base64"), "AES-GCM", false, ["encrypt"])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = new TextEncoder().encode(`xone:secret:v1:${ownerID}:${name}`)
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, Buffer.from(plaintext))
  const base64 = (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) => Buffer.from(new Uint8Array(bytes)).toString("base64")
  return { keyID: "old", alg: "AES-256-GCM", nonce: base64(iv), ciphertext: base64(sealed) }
}

async function memoryStores() {
  const stores: Rewrap.Stores = {
    secrets: SecretStore.memory(),
    providers: ProviderStore.memory(),
    connections: ConnectionStore.memory(),
    identity: IdentityStore.memory(),
    channels: ChannelStore.memory(),
    push: PushStore.memory(),
  }
  return { stores, async [Symbol.asyncDispose]() {} }
}

/** The six stores share one small pool: a pool each runs the test server out of connections. */
async function postgresStores() {
  const database = await tmpDatabase()
  const sql = new SQL({ url: database.url, max: 4 })
  await Migrations.applyAll(sql, [
    PostgresSecretStore.migration,
    PostgresProviderStore.migration,
    PostgresConnectionStore.migration,
    PostgresIdentityStore.migration,
    PostgresChannelStore.migration,
    PostgresPushStore.migration,
  ])
  const stores: Rewrap.Stores = {
    secrets: PostgresSecretStore.connect(sql),
    providers: PostgresProviderStore.connect(sql),
    connections: PostgresConnectionStore.connect(sql),
    identity: PostgresIdentityStore.connect(sql),
    channels: PostgresChannelStore.connect(sql),
    push: PostgresPushStore.connect(sql),
  }
  return {
    stores,
    async [Symbol.asyncDispose]() {
      await sql.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

/** One value in every place that keeps one, all under the old key and in the first format: twelve values. */
async function fill(stores: Rewrap.Stores) {
  const userID = Id.create("user")
  const providerID = Id.create("provider")
  const connectionID = Id.create("connection")
  const toolboxID = Id.create("toolbox")
  const bindingID = Id.create("channel")
  await stores.identity.createUser({
    id: userID,
    email: "ada@example.test",
    name: "Ada",
    role: "admin",
    passwordHash: null,
    disabled: false,
    createdAt: now,
    updatedAt: now,
    mfa: {
      secret: JSON.stringify(await sealV1(userID, "MFA_TOTP", "totp-seed")),
      pendingSecret: JSON.stringify(await sealV1(userID, "MFA_TOTP", "pending-seed")),
    },
  })
  for (const name of ["FIRST", "SECOND", "THIRD"])
    await stores.secrets.create({
      ownerID: userID,
      name,
      sealed: await sealV1(userID, name, `value-${name}`),
      createdAt: now,
      updatedAt: now,
    })
  await stores.providers.create({
    info: { id: providerID, name: "Models", kind: "openai-compatible", models: ["m"], createdAt: now, updatedAt: now },
    sealed: await sealV1(providerID, "API_KEY", "provider-key-value"),
  })
  await stores.connections.create({
    id: connectionID,
    toolboxID,
    authSchemeID: "oauth",
    scope: "shared",
    status: "authorized",
    ownerID: null,
    secretOwnerID: null,
    envFallback: false,
    secret: null,
    clientID: "client",
    sealed: {
      clientSecret: await sealV1(connectionID, "shared:clientSecret", "client-secret-value"),
      accessToken: await sealV1(connectionID, "shared:accessToken", "access-token-value"),
      refreshToken: await sealV1(connectionID, "shared:refreshToken", "refresh-token-value"),
    },
    scopes: [],
    tokenExpiresAt: null,
    fingerprint: {
      toolboxID,
      authSchemeID: "oauth",
      type: "oauth2",
      hosts: ["api.example.com"],
      scheme: "https",
      flow: "authorizationCode",
      authorizationUrl: null,
      tokenUrl: null,
      scopes: [],
      clientRegistrationID: "client",
    },
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  await stores.channels.createBinding({
    binding: {
      id: bindingID,
      name: "Support",
      agentID: "agt",
      workspaceID: "W1",
      outboundURL: "https://channel.example.test",
      approvals: "link",
      createdBy: userID,
      createdAt: now,
      disabledAt: null,
    },
    inbound: await sealV1(bindingID, "inbound", "inbound-secret"),
    outbound: await sealV1(bindingID, "outbound", "outbound-secret"),
  })
  const taskID = Id.create("run")
  await stores.push.putConfig(
    {
      taskID,
      id: "hook",
      url: "https://receiver.example.test",
      scheme: "Bearer",
      sealed: await sealV1(taskID, "hook", "push-secret"),
      createdAt: now,
    },
    10,
  )
  return { userID, providerID, connectionID, bindingID, taskID }
}

/** Every plaintext, opened with a keyring that has only the new key and refuses the first format. */
async function readAll(stores: Rewrap.Stores, ids: Awaited<ReturnType<typeof fill>>): Promise<string[]> {
  const box = await SecretBox.create({ active: "new", keys: { new: NEW }, refuseV1: true })
  const account = (await stores.identity.user(ids.userID))!
  const connection = (await stores.connections.get(ids.connectionID))!
  const binding = (await stores.channels.binding(ids.bindingID))!
  const secrets = await stores.secrets.list(ids.userID)
  const provider = (await stores.providers.get(ids.providerID))!
  return Promise.all([
    ...secrets.map((record) => box.open(ids.userID, record.name, record.sealed, "user-secret")),
    box.open(ids.providerID, "API_KEY", provider.sealed, "provider-key"),
    ConnectionStore.open(box, connection, "clientSecret", connection.sealed.clientSecret!),
    ConnectionStore.open(box, connection, "accessToken", connection.sealed.accessToken!),
    ConnectionStore.open(box, connection, "refreshToken", connection.sealed.refreshToken!),
    box.open(ids.userID, "MFA_TOTP", SecretBox.parse(account.mfa?.secret)!, "mfa"),
    box.open(ids.userID, "MFA_TOTP", SecretBox.parse(account.mfa?.pendingSecret)!, "mfa"),
    box.open(ids.bindingID, "inbound", binding.inbound, "channel"),
    box.open(ids.bindingID, "outbound", binding.outbound, "channel"),
    box.open(ids.taskID, "hook", (await stores.push.config(ids.taskID, "hook"))!.sealed!, "push"),
  ])
}

const VALUES = [
  "value-FIRST",
  "value-SECOND",
  "value-THIRD",
  "provider-key-value",
  "client-secret-value",
  "access-token-value",
  "refresh-token-value",
  "totp-seed",
  "pending-seed",
  "inbound-secret",
  "outbound-secret",
  "push-secret",
]

const rotating = () => SecretBox.create({ active: "new", keys: { old: OLD, new: NEW } })

test("the first format stays readable until it is refused, and the second binds what a value is for", async () => {
  const keys = { old: VECTOR_KEY, new: NEW }
  const box = await SecretBox.create({ active: "new", keys })
  expect(await box.open("usr_vector", "ORDERS_TOKEN", VECTOR, "user-secret")).toBe("sealed-by-the-first-format")
  const strict = await SecretBox.create({ active: "new", keys, refuseV1: true })
  await expect(strict.open("usr_vector", "ORDERS_TOKEN", VECTOR, "user-secret")).rejects.toThrow("old format")

  const totp = await box.seal("usr_a", "MFA_TOTP", "totp-seed", "mfa")
  expect(await box.open("usr_a", "MFA_TOTP", totp, "mfa")).toBe("totp-seed")
  await expect(box.open("usr_a", "MFA_TOTP", totp, "user-secret")).rejects.toThrow("could not be decrypted")
  // Relabelling the format does not get around the binding.
  await expect(box.open("usr_a", "MFA_TOTP", { ...totp, alg: "AES-256-GCM" }, "user-secret")).rejects.toThrow()
  await expect(box.open("usr_b", "MFA_TOTP", totp, "mfa")).rejects.toThrow("could not be decrypted")
  // Owner and name are separate fields, so moving the colon between them does not give the same binding.
  const split = await box.seal("a:b", "c", "value", "channel")
  await expect(box.open("a", "b:c", split, "channel")).rejects.toThrow("could not be decrypted")
})

for (const [adapter, skip, make] of [
  ["memory", false, memoryStores],
  ["postgres", !databaseURL, postgresStores],
] as const) {
  describe.skipIf(skip)(`re-wrap (${adapter})`, () => {
    test("moves every sealed field, reports counts only and changes nothing the second time", async () => {
      await using made = await make()
      const { stores } = made
      const ids = await fill(stores)
      const box = await rotating()
      const before = await Rewrap.status(stores, box)
      expect(before).toEqual({
        activeKeyID: "new",
        usage: [
          { purpose: "channel", keyID: "old", format: 1, values: 2, available: true },
          { purpose: "connection", keyID: "old", format: 1, values: 3, available: true },
          { purpose: "mfa", keyID: "old", format: 1, values: 2, available: true },
          { purpose: "provider-key", keyID: "old", format: 1, values: 1, available: true },
          { purpose: "push", keyID: "old", format: 1, values: 1, available: true },
          { purpose: "user-secret", keyID: "old", format: 1, values: 3, available: true },
        ],
        remaining: 12,
      })
      const result = await Rewrap.run(stores, box, { limit: 500 })
      expect(result).toMatchObject({ rewrapped: 9, skipped: 0, failed: 0, remaining: 0 })
      expect(result.usage.every((entry) => entry.keyID === "new" && entry.format === 2)).toBe(true)
      for (const value of [...VALUES, ids.userID, "FIRST"]) expect(JSON.stringify(result)).not.toContain(value)
      expect(await readAll(stores, ids)).toEqual(VALUES)
      const stored = await stores.secrets.entries()
      expect(await Rewrap.run(stores, box, { limit: 500 })).toMatchObject({ rewrapped: 0, remaining: 0 })
      expect(await stores.secrets.entries()).toEqual(stored)
    })

    test("continues after stopping midway, by limit or by failure", async () => {
      await using made = await make()
      const { stores } = made
      const ids = await fill(stores)
      const box = await rotating()
      expect(await Rewrap.run(stores, box, { limit: 1 })).toMatchObject({ rewrapped: 1, remaining: 11 })
      const failing: Rewrap.Stores = {
        ...stores,
        connections: {
          ...stores.connections,
          update: () => Promise.reject(new Error("connection lost")),
        },
      }
      await expect(Rewrap.run(failing, box, { limit: 500 })).rejects.toThrow("connection lost")
      expect((await Rewrap.status(stores, box)).remaining).toBe(8)
      expect(await Rewrap.run(stores, box, { limit: 500 })).toMatchObject({ failed: 0, remaining: 0 })
      expect(await readAll(stores, ids)).toEqual(VALUES)
    })

    test("a write that lands between read and re-wrap wins", async () => {
      await using made = await make()
      const { stores } = made
      const ids = await fill(stores)
      const box = await rotating()
      const account = (await stores.identity.user(ids.userID))!
      const newTotp = JSON.stringify(await box.seal(ids.userID, "MFA_TOTP", "newer-seed", "mfa"))
      const newer = await box.seal(ids.userID, "FIRST", "newer-value", "user-secret")
      const newChannel = {
        inbound: await box.seal(ids.bindingID, "inbound", "newer-inbound", "channel"),
        outbound: await box.seal(ids.bindingID, "outbound", "newer-outbound", "channel"),
      }
      const racing: Rewrap.Stores = {
        ...stores,
        channels: {
          ...stores.channels,
          // The last store read: everything below happens after all reads and before the first write.
          listBindings: async () => {
            const read = await stores.channels.listBindings()
            const secret = (await stores.secrets.entries()).find((entry) => entry.value.name === "FIRST")!
            if (secret.revision === 1) {
              await stores.secrets.update({ ...secret.value, sealed: newer }, secret.revision)
              await stores.secrets.remove(ids.userID, "SECOND")
              await stores.identity.updateUser({ ...account, mfa: { secret: newTotp } })
              await stores.channels.replaceSecrets(ids.bindingID, read[0]!, newChannel)
            }
            return read
          },
        },
      }
      expect(await Rewrap.run(racing, box, { limit: 500 })).toMatchObject({ skipped: 5, failed: 0, remaining: 0 })
      const first = (await stores.secrets.get(ids.userID, "FIRST"))!
      expect(await box.open(ids.userID, "FIRST", first.sealed, "user-secret")).toBe("newer-value")
      expect(await stores.secrets.get(ids.userID, "SECOND")).toBeUndefined()
      expect((await stores.identity.user(ids.userID))?.mfa?.secret).toBe(newTotp)
      expect((await stores.channels.binding(ids.bindingID))?.inbound).toEqual(newChannel.inbound)
    })

    test("a missing key, a wrong key and tampered or swapped ciphertext are counted and left as they are", async () => {
      await using made = await make()
      const { stores } = made
      const ids = await fill(stores)
      const [first, second, third] = await stores.secrets.entries()
      const flipped = Buffer.from(first!.value.sealed.ciphertext, "base64")
      flipped[0] = flipped[0]! ^ 1
      const tampered = { ...first!.value.sealed, ciphertext: flipped.toString("base64") }
      await stores.secrets.update({ ...first!.value, sealed: tampered }, first!.revision)
      await stores.secrets.update({ ...second!.value, sealed: third!.value.sealed }, second!.revision)
      const partial = await Rewrap.run(stores, await rotating(), { limit: 500 })
      expect(partial).toMatchObject({ failed: 2, remaining: 2 })
      expect((await stores.secrets.get(ids.userID, first!.value.name))?.sealed).toEqual(tampered)

      await using other = await make()
      await fill(other.stores)
      const wrong = await SecretBox.create({ active: "new", keys: { old: randomKey(), new: NEW } })
      expect(await Rewrap.run(other.stores, wrong, { limit: 500 })).toMatchObject({ rewrapped: 0, failed: 9 })
      const missing = await SecretBox.create({ active: "new", keys: { new: NEW } })
      const result = await Rewrap.run(other.stores, missing, { limit: 500 })
      expect(result).toMatchObject({ rewrapped: 0, failed: 9, remaining: 12 })
      expect(result.usage.every((entry) => !entry.available)).toBe(true)
      expect(await Rewrap.run(other.stores, await rotating(), { limit: 500 })).toMatchObject({ remaining: 0 })
    })
  })
}
