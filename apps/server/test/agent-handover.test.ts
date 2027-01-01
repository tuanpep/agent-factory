/** AGE-131: planned hand-over, the deadline for an active owner, and shutting an agent down. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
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

const DAY = 24 * 60 * 60 * 1000
const later = (days: number) => new Date(Date.now() + days * DAY)

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-handover-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(Array.from({ length: 8 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const ada = await userSession(server.url.origin, identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(server.url.origin, identity, { email: "bob@example.test", name: "Bob" })
  const cleo = await userSession(server.url.origin, identity, { email: "cleo@example.test", name: "Cleo" })
  const agent = (name: string, ownerID: string, backupOwnerID?: string) =>
    admin.client.agent.create({
      name,
      prompt: "Work.",
      ownerID,
      ...(backupOwnerID ? { backupOwnerID } : {}),
      purpose: "Work.",
    })
  return { url: server.url.origin, identity, admin, ada, bob, cleo, agent, app: application.builder }
}

test("a planned hand-over happens at its time, and comes before the backup when the owner leaves", async () => {
  const ctx = await setup()
  const planned = await ctx.agent("planned", ctx.ada.account.id)
  const leaving = await ctx.agent("leaving", ctx.ada.account.id, ctx.bob.account.id)
  const plan = async (id: string, at: Date) =>
    ctx.ada.client.agent.handOverRecord(id, {
      successorID: ctx.cleo.account.id,
      at: at.toISOString(),
      expectedRevision: (await ctx.admin.client.agent.record(id)).revision,
    })

  await expect(plan(planned.id, later(-1))).rejects.toMatchObject({ status: 400 })
  await expect(
    ctx.bob.client.agent.handOverRecord(planned.id, { successorID: null, expectedRevision: 1 }),
  ).rejects.toMatchObject({ status: 403 })
  expect(await plan(planned.id, later(7))).toMatchObject({ successorID: ctx.cleo.account.id })
  await plan(leaving.id, later(30))

  await ctx.app.agentRecords.enforceOwners()
  expect((await ctx.admin.client.agent.record(planned.id)).ownerID).toBe(ctx.ada.account.id)
  await ctx.app.agentRecords.enforceOwners(later(8))
  expect(await ctx.admin.client.agent.record(planned.id)).toMatchObject({
    ownerID: ctx.cleo.account.id,
    successorID: null,
    handOverAt: null,
    ownerConfirmedAt: null,
  })

  await ctx.admin.client.user.update(ctx.ada.account.id, { disabled: true })
  expect((await ctx.admin.client.agent.record(leaving.id)).ownerID).toBe(ctx.cleo.account.id)
})

test("an agent without an active owner is given one after the set time", async () => {
  const ctx = await setup()
  const alone = await ctx.agent("alone", ctx.ada.account.id)
  await ctx.admin.client.user.update(ctx.ada.account.id, { disabled: true })
  expect(await ctx.admin.client.agent.record(alone.id)).toMatchObject({
    state: "paused",
    ownerlessSince: expect.any(String),
  })

  await ctx.app.agentRecords.enforceOwners(later(13))
  expect((await ctx.admin.client.agent.record(alone.id)).ownerID).toBe(ctx.ada.account.id)
  await ctx.app.agentRecords.enforceOwners(later(15))
  expect(await ctx.admin.client.agent.record(alone.id)).toMatchObject({
    ownerID: ctx.admin.account.id,
    ownerlessSince: null,
    state: "paused",
  })

  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, governance: { ...settings.governance, ownerDeadlineDays: 0 } })
  const gone = await ctx.agent("gone", ctx.bob.account.id)
  await ctx.identity.updateUserAndRevokeSessions({ ...(await ctx.identity.user(ctx.bob.account.id))!, disabled: true })
  await ctx.app.agentRecords.enforceOwners()
  expect((await ctx.admin.client.agent.record(gone.id)).ownerID).toBe(ctx.admin.account.id)
})

test("shutting down moves schedules, refuses the credentials and keeps versions and audit", async () => {
  const ctx = await setup()
  const old = await ctx.agent("old", ctx.ada.account.id)
  const next = await ctx.agent("next", ctx.ada.account.id)
  await ctx.admin.client.agent.publish(old.id, {})
  await ctx.admin.client.agent.publish(next.id, {})
  const key = await ctx.admin.client.agentKey.create(old.id, { name: "CI" })
  const cron = await ctx.admin.client.trigger.create(old.id, {
    kind: "cron",
    name: "nightly",
    schedule: "0 1 * * *",
    runAs: ctx.admin.account.id,
    taskTemplate: "Tidy up.",
    enabled: true,
  })
  const hook = await ctx.admin.client.trigger.create(old.id, {
    kind: "webhook",
    name: "hook",
    runAs: ctx.admin.account.id,
    taskTemplate: "Take it.",
    enabled: true,
  })

  const shut = async (successorAgentID: string) =>
    ctx.admin.client.agent.shutdownRecord(old.id, {
      reason: "Replaced.",
      successorAgentID,
      expectedRevision: (await ctx.admin.client.agent.record(old.id)).revision,
    })
  await expect(shut(old.id)).rejects.toMatchObject({ status: 400 })
  expect((await shut(next.id)).state).toBe("offboarded")

  expect((await ctx.admin.client.trigger.list(next.id)).map((trigger) => trigger.id)).toEqual([cron.trigger.id])
  expect(await ctx.admin.client.trigger.list(old.id)).toMatchObject([{ id: hook.trigger.id, enabled: false }])
  expect((await ctx.admin.client.agentKey.list(old.id))[0]?.revokedAt).toEqual(expect.any(String))
  await expect(
    Client.create({ baseUrl: ctx.url, token: key.key }).run.create({ task: "hi", agentID: old.id }),
  ).rejects.toMatchObject({ status: 401 })
  await expect(ctx.admin.client.run.create({ task: "hi", agentID: old.id })).rejects.toMatchObject({ status: 403 })

  expect((await ctx.admin.client.agent.versions(old.id)).length).toBeGreaterThan(0)
  const audit = (await ctx.admin.client.audit.config()).items.map((item) => item.type)
  expect(audit).toContain("config.agent.shutdown")
  expect(audit).toContain("config.key.revoked")
})
