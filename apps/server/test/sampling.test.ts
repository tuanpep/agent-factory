/** AGE-27: consent, the per-release report and the per-run records over the real server and client. */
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
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Evaluation } from "@xone/contracts/evaluation"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

test("a user's consent, the release report and the run's records are scoped to who may see them", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-sampling-server-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([{ text: "One." }, { text: "Two." }]).model,
  })
  const server = Server.listen(application, { port: 0 })
  try {
    const url = server.url.origin
    const admin = await adminSession(url, identity)
    const owner = await userSession(url, identity, { email: "owner@example.test" })
    const other = await userSession(url, identity, { email: "other@example.test" })
    const agent = await admin.client.agent.create(AgentSpec.Input.parse({ name: "measured", prompt: "Help." }))
    const settings = await admin.client.settings.get()
    await admin.client.settings.update({
      ...settings,
      scoring: {
        ...settings.scoring,
        sampling: [
          Evaluation.Policy.parse({
            id: "answered",
            enabled: true,
            agentIDs: [agent.id],
            check: { type: "output_valid" },
            rate: 1,
            consent: "user",
          }),
        ],
      },
    })

    const finished = async (task: string) => {
      const { id } = await owner.client.run.create({ agentID: agent.id, task })
      await owner.client.run.events(id, { onEvent: () => {} })
      return id
    }
    expect(await owner.client.evaluationConsent.get()).toEqual({ granted: false })
    const unconsented = await finished("First")
    expect(await owner.client.evaluationConsent.put({ granted: true })).toEqual({ granted: true })
    expect(await other.client.evaluationConsent.get()).toEqual({ granted: false })
    const runID = await finished("Second")

    const deadline = Date.now() + 5000
    while ((await owner.client.run.evaluations(runID))[0]?.status !== "scored") {
      if (Date.now() > deadline) throw new Error("Timed out waiting for sampling")
      await Bun.sleep(5)
    }
    expect(await owner.client.run.evaluations(unconsented)).toEqual([])
    const counts = { eligible: 1, selected: 1, scored: 1, failed: 0, unavailable: 0, coverage: 1 }
    expect(await owner.client.agent.evaluations(agent.id)).toMatchObject([{ release: { version: 1 }, ...counts }])
    expect(await admin.client.agent.evaluations(agent.id)).toMatchObject([counts])
    expect(await other.client.agent.evaluations(agent.id)).toEqual([])
    await expect(other.client.run.evaluations(runID)).rejects.toThrow("No run with that ID")
    expect(await owner.client.run.scores(runID)).toEqual([])
  } finally {
    server.stop(true)
    await application.builder.close()
    await rm(directory, { recursive: true, force: true })
  }
})
