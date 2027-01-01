import { expect, test } from "bun:test"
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
import { Api } from "@xone/contracts/api"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

test("agent versions record the signed-in actor as author on create and update", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-author-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const store = ArtifactStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store, files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  try {
    const admin = await adminSession(server.url.origin, identity)
    const created = await admin.client.agent.create({ name: "author-test", prompt: "First." })
    await admin.client.agent.update(created.id, { ...created, prompt: "Second.", revision: 1 })
    const response = await fetch(
      `${server.url.origin}${Api.path(Api.routes.agent.versions.path, { agentID: created.id })}`,
      { headers: { authorization: `Bearer ${admin.token}` } },
    )
    expect(response.status).toBe(200)
    const versions = Api.routes.agent.versions.response.parse(await response.json())
    expect(versions.map((entry) => entry.author)).toEqual([admin.account.id, admin.account.id])
  } finally {
    server.stop(true)
    await application.builder.close()
    await rm(directory, { recursive: true, force: true })
  }
})
