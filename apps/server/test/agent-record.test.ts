import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"

import { Client } from "@xone/contracts/client"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-record-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
   
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin, app: application.builder }
}

test("a maintainer reads an agent record and an admin lists every record", async () => {
  const ctx = await setup()
  expect(ctx.app.settings.get().governance.mode).toBe("enforce")
  const created = await ctx.admin.client.agent.createDraft({
    name: "sketch",
    prompt: "Draft.",
    ownerID: ctx.admin.account.id,
    purpose: "Sketch orders.",
  })
  const record = await ctx.admin.client.agent.record(created.id)
  expect(record).toMatchObject({
    agentID: created.id,
    scope: "company",
    state: "configuring",
    ownerConfirmedAt: null,
    actsAs: "user",
    purpose: "Sketch orders.",
  })
  expect(await ctx.admin.client.agent.records()).toEqual([record])

  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  await expect(contributor.client.agent.record(created.id)).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.agent.records()).rejects.toMatchObject({ status: 403 })
})

test("owner, backup and purpose change without a new version", async () => {
  const ctx = await setup()
  const raw = Client.create({ baseUrl: ctx.url, token: ctx.admin.token })
  await expect(raw.agent.create({ name: "orders", prompt: "Take orders." })).rejects.toMatchObject({
    status: 400,
  })
  await expect(
    raw.agent.import({ manifest: { apiVersion: "xone.dev/agent/v1", name: "imported" } }),
  ).rejects.toMatchObject({ status: 400 })
  const created = await ctx.admin.client.agent.create({
    name: "orders",
    prompt: "Take orders.",
    ownerID: ctx.admin.account.id,
    purpose: "Take orders.",
  })
  const before = await ctx.admin.client.agent.versions(created.id)
  const record = await ctx.admin.client.agent.record(created.id)
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob", role: "contributor" })

  await expect(
    ada.client.agent.updateRecord(created.id, { purpose: "Nope.", expectedRevision: record.revision }),
  ).rejects.toMatchObject({ status: 403 })

  const handed = await ctx.admin.client.agent.updateRecord(created.id, {
    ownerID: ada.account.id,
    backupOwnerID: bob.account.id,
    purpose: "Handle orders.",
    expectedRevision: record.revision,
  })
  expect(handed).toMatchObject({ ownerID: ada.account.id, backupOwnerID: bob.account.id, purpose: "Handle orders." })
  expect(handed.ownerConfirmedAt).toBeNull()
  expect((await ctx.admin.client.agent.versions(created.id)).map((entry) => entry.hash)).toEqual(
    before.map((entry) => entry.hash),
  )

  await expect(
    ctx.admin.client.agent.updateRecord(created.id, {
      purpose: "Stale.",
      expectedRevision: record.revision,
    }),
  ).rejects.toMatchObject({ status: 409 })

  const owned = await ada.client.agent.updateRecord(created.id, {
    purpose: "Owned orders.",
    expectedRevision: handed.revision,
  })
  expect(owned.purpose).toBe("Owned orders.")

  const confirmed = await ctx.admin.client.agent.confirmRecord(created.id, { expectedRevision: owned.revision })
  expect(confirmed.ownerConfirmedAt).toEqual(expect.any(String))

  const audit = await ctx.admin.client.audit.config()
  expect(
    audit.items.some((item) => item.type === "config.agent.owner_changed" && item.actor === ctx.admin.account.id),
  ).toBe(true)
  expect(JSON.stringify(audit.items)).not.toContain("Handle orders.")

  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, governance: { mode: "observe" } })
  const observed = await raw.agent.create({ name: "notes", prompt: "Notes." })
  expect(await ctx.admin.client.agent.record(observed.id)).toMatchObject({
    ownerID: ctx.admin.account.id,
    purpose: "",
  })
})

test("an admin sets a risk tier and a builder cannot", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.agent.createDraft({
    name: "sketch",
    prompt: "Draft.",
    ownerID: ctx.admin.account.id,
    purpose: "Sketch orders.",
  })
  const record = await ctx.admin.client.agent.record(created.id)
  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  await expect(contributor.client.agent.tierObserve()).rejects.toMatchObject({ status: 403 })
  await expect(
    contributor.client.agent.tierRecord(created.id, { riskTier: "assisted", expectedRevision: record.revision }),
  ).rejects.toMatchObject({ status: 403 })
  const saved = await ctx.admin.client.agent.tierRecord(created.id, {
    riskTier: "assisted",
    expectedRevision: record.revision,
  })
  expect(saved).toMatchObject({ riskTier: "assisted", liveTier: "assisted" })
  const report = await ctx.admin.client.agent.tierObserve()
  expect(report.find((row) => row.agentID === created.id)).toMatchObject({
    riskTier: "assisted",
    proposed: "read-only",
  })
})

test("a disabled person or a service account cannot be owner or backup", async () => {
  const ctx = await setup()
  const gone = await userSession(ctx.url, ctx.identity, { email: "old@example.test" })
  await ctx.identity.updateUser({ ...gone.account, disabled: true })
  const bot = await userSession(ctx.url, ctx.identity, { email: "bot@example.test" })
  await ctx.identity.updateUser({ ...bot.account, service: true })
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const record = await ctx.admin.client.agent.record(created.id)
  const expectedRevision = record.revision

  for (const id of [gone.account.id, bot.account.id]) {
    await expect(
      ctx.admin.client.agent.updateRecord(created.id, { ownerID: id, expectedRevision }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      ctx.admin.client.agent.updateRecord(created.id, { backupOwnerID: id, expectedRevision }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      ctx.admin.client.agent.confirmRecord(created.id, { ownerID: id, expectedRevision }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(ctx.admin.client.agent.create({ name: "notes", prompt: "Notes.", ownerID: id })).rejects.toMatchObject(
      { status: 400 },
    )
  }
  expect(await ctx.admin.client.agent.record(created.id)).toEqual(record)
})

test("the backup cannot be confirmed as owner while still the backup", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test" })
  const created = await ctx.admin.client.agent.create({
    name: "orders",
    prompt: "Take orders.",
    backupOwnerID: ada.account.id,
  })
  const record = await ctx.admin.client.agent.record(created.id)
  await expect(
    ctx.admin.client.agent.confirmRecord(created.id, {
      ownerID: ada.account.id,
      expectedRevision: record.revision,
    }),
  ).rejects.toMatchObject({ status: 400 })
  expect(await ctx.admin.client.agent.record(created.id)).toEqual(record)
})

test("every change to a record adds one audit record", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test" })
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const changes = async () =>
    (await ctx.admin.client.audit.config()).items.filter((item) => item.type === "config.agent.owner_changed").length
  const before = await changes()
  const record = await ctx.admin.client.agent.record(created.id)
  const purposed = await ctx.admin.client.agent.updateRecord(created.id, {
    purpose: "Handle orders.",
    expectedRevision: record.revision,
  })
  expect(await changes()).toBe(before + 1)
  const backed = await ctx.admin.client.agent.updateRecord(created.id, {
    backupOwnerID: ada.account.id,
    expectedRevision: purposed.revision,
  })
  expect(await changes()).toBe(before + 2)
  await ctx.admin.client.agent.confirmRecord(created.id, { expectedRevision: backed.revision })
  expect(await changes()).toBe(before + 3)
})
