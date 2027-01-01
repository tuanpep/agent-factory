/** AGE-145: the company assistant passes work only to agents the person may use and that may start. */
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
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-routing-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const scripted = ScriptedModel.create(script)
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const person = (name: string) => userSession(url, identity, { email: `${name}@example.test`, name })
  await admin.client.settings.update({
    ...(await admin.client.settings.get()),
    defaultAgent: "assistant",
    titles: false,
  })
  return { admin, member: await person("member"), requests: scripted.requests }
}

async function finished(client: Awaited<ReturnType<typeof setup>>["member"]["client"], runID: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const run = await client.run.get(runID)
    if (run.status !== "running") return run
    await Bun.sleep(20)
  }
  throw new Error("Timed out")
}

const task = (agent: string) => ({ calls: [{ name: "task", arguments: { agent, description: "d", prompt: "Pay." } }] })

test("the assistant is offered, and passes work to, only the agents the person may use now", async () => {
  const { admin, member, requests } = await setup([
    task("billing"),
    { text: "Paid." },
    { text: "Billing paid it." },
    task("payroll"),
    { text: "I cannot." },
  ])
  const create = (name: string, purpose: string) => admin.client.agent.create({ name, purpose, prompt: "Help." })
  await create("assistant", "Help with anything.")
  const billing = await create("billing", "Pays invoices.")
  const payroll = await create("payroll", "Runs payroll.")
  const archive = await create("archive", "Files documents.")
  for (const grant of await admin.client.agent.grants(payroll.id))
    await admin.client.agent.revokeGrant(payroll.id, grant.id)
  const record = (await admin.client.agent.records()).find((item) => item.agentID === archive.id)!
  await admin.client.agent.pauseRecord(archive.id, { reason: "Broken.", expectedRevision: record.revision })

  const first = await member.client.run.create({ task: "pay the invoice" })
  expect((await finished(member.client, first.id)).status).toBe("completed")
  const offered = requests[0]!.tools!.find((tool) => tool.name === "task")!
  const text = JSON.stringify(offered)
  expect(text).toContain("billing: Pays invoices.")
  expect(text).not.toContain("payroll")
  expect(text).not.toContain("archive")
  expect(JSON.stringify(requests[2]!.messages)).toContain("Paid.")
  expect((await finished(member.client, first.id)).agentID).not.toBe(billing.id)

  const second = await member.client.run.create({ task: "run payroll" })
  expect((await finished(member.client, second.id)).status).toBe("completed")
  // Naming an agent that was not offered starts nothing.
  expect(requests).toHaveLength(5)
  expect(JSON.stringify(requests[4]!.messages)).toContain("must be one of: billing")
})
