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
import type { AgentSpec } from "@xone/contracts/agent-spec"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

test("agent updates use the client's revision so two editors in one process do not overwrite each other", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-revision-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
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
  try {
    const admin = await adminSession(server.url.origin, identity)
    const created = await admin.client.agent.create({ name: "shared-editor", prompt: "First." })

    const first = (await admin.client.agent.get(created.id)) as AgentSpec.Detail
    expect(first.revision).toBe(1)
    const second = (await admin.client.agent.get(created.id)) as AgentSpec.Detail

    await admin.client.agent.update(created.id, {
      ...first.spec,
      prompt: "Second.",
      revision: first.revision,
    } as never)
    expect((await admin.client.agent.get(created.id)).spec.prompt).toBe("Second.")

    const stale = await admin.client.agent
      .update(created.id, { ...second.spec, prompt: "Stale.", revision: second.revision } as never)
      .catch((cause: unknown) => cause)
    expect(stale).toMatchObject({ status: 409 })
    expect((await admin.client.agent.get(created.id)).spec.prompt).toBe("Second.")
  } finally {
    server.stop(true)
    await application.builder.close()
    await rm(directory, { recursive: true, force: true })
  }
})
