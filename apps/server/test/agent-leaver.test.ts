/** AGE-116: disabling a person moves or pauses the shared agents they own. */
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

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-leaver-"))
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
    model: ScriptedModel.create(Array.from({ length: 8 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin }
}

test("disabling an owner hands the agent to its backup and pauses one with none", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const kept = await ctx.admin.client.agent.create({
    name: "kept",
    prompt: "Keep going.",
    ownerID: ada.account.id,
    backupOwnerID: bob.account.id,
    purpose: "Keep going.",
  })
  const alone = await ctx.admin.client.agent.create({
    name: "alone",
    prompt: "Alone.",
    ownerID: ada.account.id,
    purpose: "No backup.",
  })
  const keptBefore = await ctx.admin.client.agent.record(kept.id)
  await ctx.admin.client.agent.confirmRecord(kept.id, { expectedRevision: keptBefore.revision })

  await ctx.admin.client.user.update(ada.account.id, { disabled: true })
  expect(await ctx.admin.client.agent.record(kept.id)).toMatchObject({
    ownerID: bob.account.id,
    backupOwnerID: null,
    ownerConfirmedAt: null,
    state: "active",
  })
  expect(await ctx.admin.client.agent.record(alone.id)).toMatchObject({
    ownerID: ada.account.id,
    state: "paused",
    statusReason: "The owner was disabled.",
  })
  await expect(ada.client.run.create({ task: "hello", agentID: kept.id })).rejects.toMatchObject({ status: 401 })
  const running = await bob.client.run.create({ task: "hello", agentID: kept.id })
  expect(running.agentID).toBe(kept.id)
  await expect(ctx.admin.client.run.create({ task: "hello", agentID: alone.id })).rejects.toMatchObject({
    status: 403,
    message: "This agent is unavailable.",
  })

  const moved = await ctx.admin.client.agent.record(kept.id)
  const confirmed = await ctx.admin.client.agent.confirmRecord(kept.id, { expectedRevision: moved.revision })
  expect(confirmed.ownerConfirmedAt).toEqual(expect.any(String))

  await ctx.admin.client.user.update(ada.account.id, { disabled: false })
  expect((await ctx.admin.client.agent.record(kept.id)).ownerID).toBe(bob.account.id)
  expect((await ctx.admin.client.agent.record(alone.id)).state).toBe("paused")

  await ctx.admin.client.user.update(ada.account.id, { disabled: true })
  expect((await ctx.admin.client.agent.record(kept.id)).ownerID).toBe(bob.account.id)

  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.some((item) => item.type === "config.agent.owner_changed" && item.target === kept.id)).toBe(true)
  expect(audit.items.some((item) => item.type === "config.agent.paused" && item.target === alone.id)).toBe(true)
})

test("deleting an owner hands the agent over before the account is removed", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const kept = await ctx.admin.client.agent.create({
    name: "kept",
    prompt: "Keep going.",
    ownerID: ada.account.id,
    backupOwnerID: bob.account.id,
    purpose: "Keep going.",
  })
  await ctx.admin.client.user.remove(ada.account.id)
  expect(await ctx.admin.client.agent.record(kept.id)).toMatchObject({
    ownerID: bob.account.id,
    ownerConfirmedAt: null,
    state: "active",
  })
})
