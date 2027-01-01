/** AGE-148: one file that shows why a published version was allowed to run. */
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
import { EvidencePack } from "@xone/contracts/evidence-pack"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const SECRET = "sk-evidence-canary-9f31"
const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-evidence-"))
  const identity = IdentityStore.memory()
  const agents = AgentStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents,
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    secretKeyring: KEYRING,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(Array.from({ length: 5 }, () => ({ text: "Done." }))).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  return { url, identity, agents, admin: await adminSession(url, identity) }
}

test("a reviewer reads who, what, where and whose approval from one stable file without secrets", async () => {
  const ctx = await setup()
  const client = ctx.admin.client
  await client.secret.put("ORDERS_TOKEN", { value: SECRET })
  const agent = await client.agent.create({ name: "orders", description: "Orders.", prompt: "Work." })
  await client.agent.update(agent.id, {
    name: "orders",
    description: "Orders.",
    prompt: `Work with ${SECRET}.`,
    changelog: `Uses ${SECRET}`,
    revision: (await client.agent.get(agent.id)).revision,
  })
  const testCase = await client.agentTest.create(agent.id, {
    name: `calls with ${SECRET}`,
    task: `Send ${SECRET}`,
    assertions: [{ type: "finished_ok" }],
  })
  await client.agentTest.run(agent.id, { caseID: testCase.id, candidate: { agent: { version: 2 } } })

  const url = `${ctx.url}/api/agents/${agent.id}/versions/2/evidence`
  const headers = { authorization: `Bearer ${ctx.admin.token}` }
  const first = await fetch(url, { headers })
  const text = await first.text()
  expect(first.status).toBe(200)
  expect(first.headers.get("content-disposition")).toContain(`evidence-${agent.id}-v2.json`)
  expect(await (await fetch(url, { headers })).text()).toBe(text)
  expect(text).not.toContain(SECRET)

  const pack = EvidencePack.Info.parse(JSON.parse(text))
  expect(pack.builtBy.publishedBy.name).not.toBe(EvidencePack.NOT_RECORDED)
  expect(pack.builtBy.contributors).not.toBe(EvidencePack.NOT_RECORDED)
  expect(pack.models).toMatchObject([{ agent: "agent", use: "main", processingLocation: EvidencePack.NOT_RECORDED }])
  expect(pack.data).toMatchObject({ knowledgeBases: [], delegates: [] })
  expect(pack.tests.runs).toMatchObject([{ caseName: "calls with ***", status: "passed" }])
  expect(pack.approval).toBe(EvidencePack.NOT_RECORDED)
  expect(pack.changes).toMatchObject({ changelog: "Uses ***", previousVersion: 1 })
  expect(pack.changes.fields.map((field) => field.path)).toContain("prompt")
  expect(pack.owner).toMatchObject({ owner: { name: expect.any(String) } })

  // A version stored before releases and approvals existed says so instead of guessing.
  const stored = (await ctx.agents.version(agent.id, 1))!
  delete stored.governance
  delete stored.release
  const versions = ctx.agents.versions.bind(ctx.agents)
  ctx.agents.versions = async (id) => (await versions(id)).map((record) => (record.version === 1 ? stored : record))
  expect(await client.agent.evidence(agent.id, 1)).toMatchObject({
    releaseDigest: EvidencePack.NOT_RECORDED,
    models: EvidencePack.NOT_RECORDED,
    data: EvidencePack.NOT_RECORDED,
    approval: EvidencePack.NOT_RECORDED,
    builtBy: { contributors: EvidencePack.NOT_RECORDED },
  })

  await expect(client.agent.evidence(agent.id, 9)).rejects.toMatchObject({ status: 404 })
  const other = await userSession(ctx.url, ctx.identity, { email: "reader@example.test" })
  await expect(other.client.agent.evidence(agent.id, 2)).rejects.toMatchObject({ status: 403 })
})

test("the approver who released a version is named in its evidence, and an approver may read it", async () => {
  const ctx = await setup()
  const client = ctx.admin.client
  const pat = await userSession(ctx.url, ctx.identity, { email: "pat@example.test", name: "Pat" })
  await client.user.update(pat.account.id, { approver: true })
  const settings = await client.settings.get()
  await client.settings.update({ ...settings, governance: { mode: "enforce" } })
  const agent = await client.agent.create({ name: "orders", description: "Orders.", prompt: "Work." })
  const review = (await client.approval.list({ state: "pending" })).find((item) => item.subjectID === agent.id)!
  await pat.client.approval.approve(review.id, { note: "Checked" })

  expect(await pat.client.agent.evidence(agent.id, 1)).toMatchObject({
    approval: { by: { id: pat.account.id, name: "Pat" }, note: "Checked", route: "queue", builtItToo: false },
  })
})
