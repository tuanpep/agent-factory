import { expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"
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
import { Trigger } from "@xone/contracts/trigger"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

test("admins set run limits; an extra run is refused with 429 until a place is free", async () => {
  await using project = await tmpProject()
  const scripted = ScriptedModel.create(Array.from({ length: 10 }, () => ({ text: "Done." })))
  const held = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: scripted.model.id,
    generate: (request) => held.promise.then(() => scripted.model.generate(request)),
  }
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model,
  })
  const server = Server.listen(application, { port: 0 })
  const url = server.url.origin
  try {
    const admin = await adminSession(url, identity)
    const user = await userSession(url, identity, { email: "user@example.test" })
    const { spec } = await admin.client.agent.import({
      manifest: { apiVersion: "xone.dev/agent/v1", name: "helper" },
    })
    await admin.client.agent.saveDraft(spec.id, { name: "helper", description: "Helps.", prompt: "Help." })
    await admin.client.agent.publish(spec.id)
    const settings = await admin.client.settings.get()
    expect(settings.runLimits).toEqual({})
    await admin.client.settings.update({ ...settings, runLimits: { perUser: 1, total: 2 } })

    const first = await user.client.run.create({ task: "One", agentID: spec.id })
    await expect(user.client.run.create({ task: "Two", agentID: spec.id })).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining("You already have 1 run in progress"),
    })
    await admin.client.run.create({ task: "Mine", agentID: spec.id })
    const third = await userSession(url, identity, { email: "third@example.test" })
    await expect(third.client.run.create({ task: "Three", agentID: spec.id })).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining("The server already has 2 runs in progress"),
    })

    const hook = await admin.client.trigger.create(spec.id, {
      kind: "webhook",
      taskTemplate: "Go",
      runAs: admin.account.id,
      maxConcurrentRuns: 5,
    })
    const delivered = await fetch(
      `${url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: hook.trigger.id })}`,
      {
        method: "POST",
        headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: hook.secret! },
        body: "{}",
      },
    )
    expect(delivered.status).toBe(429)

    held.resolve()
    await user.client.run.events(first.id, { onEvent: () => {} })
    await user.client.run.create({ task: "Again", agentID: spec.id })
  } finally {
    held.resolve()
    server.stop(true)
    await application.builder.close()
  }
})
