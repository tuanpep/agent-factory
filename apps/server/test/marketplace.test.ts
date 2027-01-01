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
import { ToolboxStore } from "@xone/builder/toolbox-store"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-marketplace-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts,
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
  return { client: admin.client }
}

test("lists marketplace entries and adds GitHub as a toolbox draft", async () => {
  const { client } = await setup()
  const entries = await client.marketplace.list()
  expect(entries.map((entry) => entry.id)).toEqual(["github"])
  const added = await client.marketplace.add("github")
  expect(added.created).toBe(true)
  expect(added.toolbox.spec.name).toBe("github")
  expect(added.toolbox.publishedVersion).toBeNull()
  const again = await client.marketplace.add("github")
  expect(again.created).toBe(false)
  expect(again.toolbox.id).toBe(added.toolbox.id)
})

test("creates a custom HTTP toolbox draft", async () => {
  const { client } = await setup()
  const added = await client.marketplace.custom({
    kind: "api",
    name: "orders",
    prefix: "orders",
    baseUrl: "https://api.orders.example.com",
    operationName: "list_orders",
    operationDescription: "List orders.",
    method: "GET",
    path: "/orders",
    auth: { type: "bearer" },
  })
  expect(added.created).toBe(true)
  expect(added.toolbox.spec.prefix).toBe("orders")
  expect(added.toolbox.publishedVersion).toBeNull()
})
