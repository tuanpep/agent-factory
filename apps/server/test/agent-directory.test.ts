/** AGE-104: the directory lists only agents a person may use, and hides private tool names. */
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
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-directory-"))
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

test("search by purpose, hide what the person cannot use, and drop a paused agent", async () => {
  const ctx = await setup()
  const orders = await ctx.admin.client.agent.create({
    name: "orders",
    prompt: "Take orders.",
    description: "Takes orders.",
    ownerID: ctx.admin.account.id,
    purpose: "Take customer orders.",
  })
  const payroll = await ctx.admin.client.agent.create({
    name: "payroll",
    prompt: "Run payroll.",
    ownerID: ctx.admin.account.id,
    purpose: "Pay salaries.",
  })
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada", role: "contributor" })
  const [everyone] = await ctx.admin.client.agent.grants(payroll.id)
  await ctx.admin.client.agent.revokeGrant(payroll.id, everyone!.id)

  const found = await ada.client.agent.directory({ q: "customer" })
  expect(found.map((card) => card.id)).toEqual([orders.id])
  expect(found[0]).toMatchObject({
    purpose: "Take customer orders.",
    ownerName: ctx.admin.account.name,
    actsAs: "user",
    accessNote: null,
  })
  expect((await ada.client.agent.directory()).map((card) => card.id)).not.toContain(payroll.id)
  expect((await ctx.admin.client.agent.directory()).map((card) => card.id)).toContain(payroll.id)
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, directoryFeatured: [orders.id] })
  expect((await ada.client.agent.directory({ q: "customer" }))[0]?.featured).toBe(true)

  const record = await ctx.admin.client.agent.record(orders.id)
  await ctx.admin.client.agent.pauseRecord(orders.id, { reason: "Hold orders.", expectedRevision: record.revision })
  expect((await ada.client.agent.directory()).map((card) => card.id)).not.toContain(orders.id)
})

test("a card does not name a private tool", async () => {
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
  const [card] = await ada.client.agent.directory({ q: "books" })
  const text = JSON.stringify(card)
  expect(text).not.toContain("write_file")
  expect(text).not.toContain("ledger")
  expect(card?.changes.join(" ")).toContain("tool you cannot open")

  const [adminCard] = await ctx.admin.client.agent.directory({ q: "books" })
  expect(adminCard?.changes.join(" ")).toContain("Save a file")
  expect(adminCard?.changes.join(" ")).not.toContain("tool you cannot open")
  expect(card?.id).toBe(agent.id)
})

test("the directory stays usable with many agents", async () => {
  const ctx = await setup()
  await Promise.all(
    Array.from({ length: 40 }, (_, index) =>
      ctx.admin.client.agent.create({
        name: `helper-${index}`,
        prompt: "Help.",
        ownerID: ctx.admin.account.id,
        purpose: index === 17 ? "Find the seventeenth helper." : "Help with everyday questions.",
      }),
    ),
  )
  const listed = await ctx.admin.client.agent.directory()
  expect(listed.length).toBeGreaterThanOrEqual(40)
  expect((await ctx.admin.client.agent.directory({ q: "seventeenth" })).map((card) => card.name)).toEqual(["helper-17"])
})

test("reads and changes cover tools reached through tool search and subagents", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.toolbox.create({
    name: "files",
    prefix: "files",
    sources: [{ type: "native", tools: ["read_file", "write_file"] }],
  })
  const box = await ctx.admin.client.toolbox.publish(created.id, {})
  const ref = { toolbox: box.id, version: box.publishedVersion ?? 1 }
  const own = { ownerID: ctx.admin.account.id, purpose: "Handle files." }
  await ctx.admin.client.agent.create({ ...own, name: "searcher", prompt: "Search.", tools: [{ ...ref, discover: true }] })
  const writer = await ctx.admin.client.agent.create({
    ...own,
    name: "writer",
    prompt: "Write.",
    mode: "subagent",
    tools: [ref],
  })
  await ctx.admin.client.agent.create({ ...own, name: "lead", prompt: "Lead.", subagents: [writer.id] })

  const cards = await ctx.admin.client.agent.directory()
  for (const name of ["searcher", "lead"]) {
    const card = cards.find((item) => item.name === name)
    expect(card?.reads.join(" ")).toContain("Read")
    expect(card?.changes.join(" ")).toContain("Save a file")
  }
})
