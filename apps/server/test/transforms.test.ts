/** Agent transforms through the API: checked at compile time, pinned by the release and recorded without content. */
import { describe, expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Event } from "@xone/contracts/event"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

async function serve() {
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(Array.from({ length: 5 }, () => ({ text: "Done." })))
  const files = FileStore.memory()
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    runs: Store.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  const { client } = await adminSession(server.url.origin, identity)
  return {
    client,
    scripted,
    async run(agentID: string, version?: number) {
      const run = await client.run.create({ agentID, task: "tidy   me", ...(version ? { version } : {}) })
      const events: Event.Info[] = []
      await client.run.events(run.id, { onEvent: (event) => void ("seq" in event && events.push(event)) })
      return events
    },
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

const tidy: NonNullable<AgentSpec.Info["transforms"]>[number] = {
  id: "tidy",
  type: "normalize.whitespace",
  stage: "input",
  order: 1,
  maxChars: 1000,
  onFailure: "stop",
}

describe("agent transforms", () => {
  test("a published version runs its own transforms, and without any nothing changes", async () => {
    await using server = await serve()
    const agent = await server.client.agent.create({ name: "clerk" })
    const [plain] = await server.client.agent.versions(agent.id)
    const before = await server.run(agent.id)
    expect(before.find((event) => event.type === "run.started")).toMatchObject({ task: "tidy   me" })
    expect(before.some((event) => event.type === "transform.evaluated")).toBe(false)

    const current = await server.client.agent.get(agent.id)
    // An empty list is no configuration: the same agent, under the same hash and release digest.
    await server.client.agent.update(agent.id, { ...current.spec, transforms: [], revision: current.revision })
    const emptied = (await server.client.agent.versions(agent.id)).at(0)!
    expect(emptied.hash).toBe(plain!.hash)
    expect(emptied.release!.digest).toBe(plain!.release!.digest)

    const next = await server.client.agent.get(agent.id)
    await server.client.agent.update(agent.id, { ...next.spec, transforms: [tidy], revision: next.revision })
    const changed = (await server.client.agent.versions(agent.id)).toSorted((a, b) => b.version - a.version)[0]!
    expect(changed.release!.digest).not.toBe(plain!.release!.digest)

    const after = await server.run(agent.id)
    expect(after.find((event) => event.type === "run.started")).toMatchObject({ task: "tidy me" })
    expect(after.find((event) => event.type === "transform.evaluated")).toMatchObject({
      transformID: "tidy",
      stage: "input",
      outcome: "applied",
    })
    // The earlier release still has none.
    const pinned = await server.run(agent.id, plain!.version)
    expect(pinned.some((event) => event.type === "transform.evaluated")).toBe(false)
  })

  test("duplicate positions and a stage the type cannot run at are compile errors", async () => {
    await using server = await serve()
    const failure = await server.client.agent
      .create({
        name: "broken",
        transforms: [tidy, { ...tidy, id: "again" }, { ...tidy, id: "late", order: 2, stage: "output" }],
      })
      .then(
        (agent) => server.client.agent.get(agent.id).then((detail) => detail.errors),
        (error: unknown) => error,
      )
    const text = JSON.stringify(failure)
    expect(text).toContain("already has position 1")
    expect(text).toContain("cannot run at stage 'output'")
  })
})
