/** AGE-112: a person may ask for a listed agent, and approval gives only that access. */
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
  const directory = await mkdtemp(path.join(tmpdir(), "xone-access-request-"))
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
    model: ScriptedModel.create([{ text: "Done." }]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin }
}

async function ungrant(admin: Awaited<ReturnType<typeof adminSession>>, agentID: string) {
  const [everyone] = await admin.client.agent.grants(agentID)
  await admin.client.agent.revokeGrant(agentID, everyone!.id)
}

test("a hidden agent stays out of the directory, and a listed one can be requested", async () => {
  const ctx = await setup()
  const hidden = await ctx.admin.client.agent.create({
    name: "payroll",
    prompt: "Pay.",
    ownerID: ctx.admin.account.id,
    purpose: "Pay salaries.",
  })
  const listed = await ctx.admin.client.agent.create({
    name: "orders",
    prompt: "Take orders.",
    ownerID: ctx.admin.account.id,
    purpose: "Take customer orders.",
  })
  await ungrant(ctx.admin, hidden.id)
  await ungrant(ctx.admin, listed.id)
  const record = await ctx.admin.client.agent.record(listed.id)
  await ctx.admin.client.agent.updateRecord(listed.id, { listed: true, expectedRevision: record.revision })

  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const cards = await ada.client.agent.directory()
  expect(cards.map((card) => card.id)).toEqual([listed.id])
  expect(cards[0]).toMatchObject({ usable: false, name: "orders" })
  await expect(ada.client.agent.requestAccess(hidden.id, { reason: "Please." })).rejects.toMatchObject({ status: 404 })
  const refused = ada.client.run.create({ task: "hi", agentID: listed.id })
  await expect(refused).rejects.toMatchObject({ message: "You cannot use this agent" })

  const asked = await ada.client.agent.requestAccess(listed.id, { reason: "I take orders." })
  expect(asked).toMatchObject({ agentID: listed.id, need: "use", state: "pending", agentName: "orders" })
  expect(JSON.stringify(asked)).not.toContain("toolbox")
  const again = await ada.client.agent.requestAccess(listed.id, { reason: "Still need it." })
  expect(again.id).toBe(asked.id)

  const inbox = await ctx.admin.client.inbox.list()
  expect(inbox.items.some((item) => item.kind === "access" && item.access?.id === asked.id)).toBe(true)
  expect(JSON.stringify(inbox)).not.toContain("ledger")

  await expect(ada.client.approval.approve(asked.id, { note: "self" })).rejects.toMatchObject({ status: 403 })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob", role: "contributor" })
  await expect(bob.client.approval.approve(asked.id, {})).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.approval.reject(asked.id, { note: "No." })).rejects.toMatchObject({ status: 403 })

  const decided = await ctx.admin.client.approval.approve(asked.id, { note: "Yes, take orders." })
  expect(decided.state).toBe("approved")
  // Only the asked-for agent opens: nothing else changes for Ada or for anyone else.
  expect((await ada.client.agent.list()).map((agent) => agent.id)).toEqual([listed.id])
  expect((await bob.client.agent.list()).map((agent) => agent.id)).toEqual([])
  const run = await ada.client.run.create({ task: "hi", agentID: listed.id })
  expect(run.id).toEqual(expect.any(String))

  const results = await ada.client.inbox.list({ kind: "result" })
  expect(
    results.items.some((item) => item.access?.state === "approved" && item.access.decisionNote === "Yes, take orders."),
  ).toBe(true)
  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.map((entry) => entry.type)).toEqual(
    expect.arrayContaining([
      "config.agent.listed_changed",
      "config.agent.access_requested",
      "config.agent.access_approved",
      "config.agent.access_granted",
    ]),
  )
})

test("a request never names a private toolbox, and approving it grants only that tool", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.toolbox.create({
    name: "ledger",
    prefix: "ledger",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const box = await ctx.admin.client.toolbox.publish(created.id, {})
  await ctx.admin.client.toolbox.maintainers(box.id, { maintainers: [ctx.admin.account.id], visibility: "private" })
  const agent = await ctx.admin.client.agent.create({
    name: "books",
    prompt: "Keep the books.",
    ownerID: ctx.admin.account.id,
    purpose: "Keep the books.",
    tools: [{ toolbox: box.id, version: box.publishedVersion ?? 1 }],
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const asked = await ada.client.agent.requestAccess(agent.id, { reason: "I keep the books." })
  expect(asked.need).toBe("tool")
  expect(JSON.stringify(asked)).not.toContain("ledger")
  expect(JSON.stringify(asked)).not.toContain(box.id)
  const mine = await ada.client.agent.accessRequests()
  expect(JSON.stringify(mine)).not.toContain("ledger")

  await ctx.admin.client.approval.approve(asked.id, { note: "Yes, for your work." })
  const grants = await ctx.admin.client.agent.grants(agent.id)
  expect(grants.some((grant) => grant.audience.kind === "person" && grant.audience.userID === ada.account.id)).toBe(
    false,
  )
  expect(JSON.stringify(await ada.client.inbox.list({ kind: "result" }))).not.toContain("ledger")
  const [card] = await ada.client.agent.directory({ q: "books" })
  expect(JSON.stringify(card)).not.toContain("ledger")
  expect(card?.changes.join(" ")).not.toContain("tool you cannot open")
})

test("a declined request is reported, and the person still cannot use the agent", async () => {
  const ctx = await setup()
  const listed = await ctx.admin.client.agent.create({
    name: "billing",
    prompt: "Bill.",
    ownerID: ctx.admin.account.id,
    purpose: "Send invoices.",
  })
  await ungrant(ctx.admin, listed.id)
  const record = await ctx.admin.client.agent.record(listed.id)
  await ctx.admin.client.agent.updateRecord(listed.id, { listed: true, expectedRevision: record.revision })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const asked = await ada.client.agent.requestAccess(listed.id, { reason: "I send invoices." })
  const decided = await ctx.admin.client.approval.reject(asked.id, { note: "Not this quarter." })
  expect(decided.state).toBe("rejected")
  expect((await ada.client.agent.list()).map((agent) => agent.id)).not.toContain(listed.id)
  const results = await ada.client.inbox.list({ kind: "result" })
  expect(
    results.items.some((item) => item.access?.state === "declined" && item.access.decisionNote === "Not this quarter."),
  ).toBe(true)
  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.map((entry) => entry.type)).toContain("config.agent.access_declined")
})

test("the daily limit stops a sixth request", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const agents = []
  for (let index = 0; index < 6; index++) {
    const agent = await ctx.admin.client.agent.create({
      name: `listed-${index}`,
      prompt: "Help.",
      ownerID: ctx.admin.account.id,
      purpose: "Help.",
    })
    await ungrant(ctx.admin, agent.id)
    const record = await ctx.admin.client.agent.record(agent.id)
    await ctx.admin.client.agent.updateRecord(agent.id, { listed: true, expectedRevision: record.revision })
    agents.push(agent)
  }
  for (const agent of agents.slice(0, 5)) await ada.client.agent.requestAccess(agent.id, { reason: "Need it." })
  await expect(ada.client.agent.requestAccess(agents[5]!.id, { reason: "Need it." })).rejects.toMatchObject({
    status: 400,
  })
})

test("approving a knowledge request lets the person read that base only", async () => {
  const ctx = await setup()
  const asked1 = await ctx.admin.client.knowledge.create({ name: "handbook" })
  const other = await ctx.admin.client.knowledge.create({ name: "salaries" })
  const agent = await ctx.admin.client.agent.create({
    name: "guide",
    prompt: "Answer from the handbook.",
    ownerID: ctx.admin.account.id,
    purpose: "Answer policy questions.",
    knowledgeBases: [asked1.id],
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const asked = await ada.client.agent.requestAccess(agent.id, { reason: "I need the policies." })
  expect(asked.need).toBe("knowledge")
  expect((await ada.client.knowledge.list()).map((base) => base.id)).toEqual([])

  await ctx.admin.client.approval.approve(asked.id, {})
  const readable = (await ada.client.knowledge.list()).map((base) => base.id)
  expect(readable).toContain(asked1.id)
  expect(readable).not.toContain(other.id)
})
