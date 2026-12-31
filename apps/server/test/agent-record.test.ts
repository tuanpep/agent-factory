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
  const created = await ctx.admin.client.agent.createDraft({ name: "sketch", prompt: "Draft." })
  const record = await ctx.admin.client.agent.record(created.id)
  expect(record).toMatchObject({
    agentID: created.id,
    scope: "company",
    state: "configuring",
    ownerConfirmedAt: null,
    actsAs: "user",
    purpose: "",
  })
  expect(await ctx.admin.client.agent.records()).toEqual([record])

  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  await expect(contributor.client.agent.record(created.id)).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.agent.records()).rejects.toMatchObject({ status: 403 })
})
