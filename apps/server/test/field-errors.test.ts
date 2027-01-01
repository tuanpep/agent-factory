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
import { AgentSpec } from "@xone/contracts/agent-spec"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

test("agent, trigger and key saves answer typed field errors", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-field-errors-"))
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
    const created = await admin.client.agent.create({ name: "field-errors", prompt: "First." })

    await expect(admin.client.agent.create({ name: "field-errors", prompt: "Again." })).rejects.toMatchObject({
      status: 400,
      fields: [{ path: ["name"], message: expect.stringContaining("already exists") }],
    })

    await expect(
      admin.client.trigger.create(created.id, {
        kind: "cron",
        schedule: "not a schedule",
        taskTemplate: "Check the queue.",
        runAs: admin.account.id,
      }),
    ).rejects.toMatchObject({
      status: 400,
      fields: [{ path: ["schedule"], message: expect.any(String) }],
    })

    await expect(
      admin.client.trigger.create(created.id, {
        kind: "cron",
        schedule: "0 9 * * *",
        taskTemplate: "Check the queue.",
        runAs: "usr_00000000-0000-7000-8000-000000000000",
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: "runAs must name an enabled user",
      fields: [{ path: ["runAs"], message: "runAs must name an enabled user" }],
    })

    await expect(admin.client.agentKey.create(created.id, { name: " " })).rejects.toMatchObject({
      status: 400,
      fields: [{ path: ["name"], message: expect.stringContaining("key name") }],
    })

    await expect(
      admin.client.agent.create({ name: "oversized", prompt: "x".repeat(AgentSpec.Bounds.prompt + 1) }),
    ).rejects.toMatchObject({
      status: 400,
      fields: [
        {
          path: ["prompt"],
          message: `Use a prompt of at most ${AgentSpec.Bounds.prompt} characters`,
        },
      ],
    })
  } finally {
    server.stop(true)
    await application.builder.close()
    await rm(directory, { recursive: true, force: true })
  }
})
