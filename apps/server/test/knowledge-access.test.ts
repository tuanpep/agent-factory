import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { Artifacts } from "@xone/builder/artifacts"
import { Evidence } from "@xone/builder/evidence"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const DAY = 24 * 60 * 60 * 1000
const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-knowledge-access-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  // The artifact clock and retention are the two things expiry depends on; tests move them.
  const clock = { offset: 0, retentionDays: undefined as number | undefined }
  const artifacts = Artifacts.create({
    store: ArtifactStore.memory(() => Date.now() + clock.offset),
    files,
    writes: true,
    retentionDays: () => clock.retentionDays,
  })
  const identity = IdentityStore.memory()
  const script: ScriptedModel.Reply[] = []
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files,
    artifacts,
    identity,
    runs: Store.memory(),
    knowledgeStore: KnowledgeStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    model: ScriptedModel.create(script).model,
  })
  await application.builder.settings.update({ ...application.builder.settings.get(), permission: { "*": "allow" } })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const alice = await userSession(url, identity, { email: "alice@test.local", name: "Alice" })
  const bob = await userSession(url, identity, { email: "bob@test.local", name: "Bob" })
  return { url, app: application.builder, artifacts: application.artifacts, admin, alice, bob, script, clock }
}

type Context = Awaited<ReturnType<typeof setup>>

const text = (content: string) => new Blob([content], { type: "text/plain" })

/** An org policy base with two relevant passages and a distractor, and a receipt only Alice may read. */
async function corpus(ctx: Context) {
  const policy = await ctx.alice.client.knowledge.create({ name: "policy", visibility: "org" })
  const receipts = await ctx.alice.client.knowledge.create({ name: "receipts" })
  const upload = (baseID: string, name: string, content: string) =>
    ctx.alice.client.knowledge.upload(baseID, text(content), name)
  const flights = await upload(policy.id, "flights.txt", "Economy class is required for flights under six hours.")
  const hotels = await upload(policy.id, "hotels.txt", "Domestic hotel stays are capped at 3000000 per night.")
  const cafeteria = await upload(policy.id, "cafeteria.txt", "The cafeteria closes at six and serves hot lunch.")
  const receipt = await upload(receipts.id, "receipt.txt", "Falcon taxi receipt: total 999 paid by corporate card.")
  const toolbox = await ctx.admin.client.toolbox.create({
    name: "knowledge",
    prefix: "knowledge",
    sources: [{ type: "native", tools: ["knowledge_search", "knowledge_read"] }],
  })
  const published = await ctx.admin.client.toolbox.publish(toolbox.id, {})
  const agent = await ctx.admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "researcher",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
      knowledgeBases: [policy.id, receipts.id],
    }),
  )
  await ctx.admin.client.agent.publish(agent.id)
  return { policy, receipts, flights, hotels, cafeteria, receipt, agent }
}

async function stream(client: Context["bob"]["client"], runID: string) {
  const events: Event.Streamed[] = []
  await client.run.events(runID, { onEvent: (event) => void events.push(event) })
  return events
}

/** A run of Bob's that searches once. Returns the run and what it cited. */
async function search(ctx: Context, agentID: string, query: string, limit: number) {
  ctx.script.push({ calls: [{ name: "knowledge_search", arguments: { query, limit } }] }, { text: "Done." })
  const run = await ctx.bob.client.run.create({ agentID, task: query })
  const events = await stream(ctx.bob.client, run.id)
  const call = events.find((event) => event.type === "tool.finished")
  return { run, events, citations: (call?.type === "tool.finished" && call.citations) || [] }
}

const reference = (passage: { documentID: string; chunkIndex: number; revision?: string }) =>
  `${passage.documentID}#${passage.chunkIndex}@${passage.revision}`

const percent = (part: number, whole: number) => `${part}/${whole} (${Math.round((part / whole) * 100)}%)`

test("preview and execution agree on a labeled policy query set, reported at a fixed cutoff", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  const K = 3
  /** `expected` is the one passage that answers the query for Bob; none means Bob should get no answer. */
  const cases: { q: string; expected?: Knowledge.Document }[] = [
    { q: "economy class flights", expected: made.flights },
    { q: "domestic hotel cap per night", expected: made.hotels },
    // Shares "six" with the cafeteria distractor.
    { q: "flights under six hours", expected: made.flights },
    { q: "falcon taxi receipt total" },
    { q: "parental leave allowance" },
  ]
  const results = []
  for (const item of cases) {
    const preview = await ctx.bob.client.knowledge.preview({
      q: item.q,
      knowledgeBaseIDs: [made.policy.id, made.receipts.id],
      limit: K,
    })
    const executed = await search(ctx, made.agent.id, item.q, K)
    expect(executed.citations.map(reference)).toEqual(preview.hits.map(reference))
    expect(preview.sources).toEqual([
      { knowledgeBaseID: made.policy.id, name: "policy", status: "searched" },
      { knowledgeBaseID: made.receipts.id, status: "unavailable" },
    ])
    results.push({ ...item, cited: executed.citations })
  }

  // Both ran against the revisions the index reports.
  const index = await ctx.bob.client.knowledge.index(made.policy.id)
  const revisions = new Map(index.documents.map((document) => [document.documentID, document.revision]))
  const cited = results.flatMap((result) => result.cited)
  for (const citation of cited) {
    expect(citation.revision).toBe(revisions.get(citation.documentID)!)
    expect(citation.passage).toBe(`${citation.documentID}#${citation.chunkIndex}`)
    expect(citation.source).toBe(`knowledge/${citation.knowledgeBaseID}/${citation.documentID}`)
    expect(citation.documentID).not.toBe(made.receipt.id)
  }

  const answerable = results.filter((result) => result.expected)
  const unanswerable = results.filter((result) => !result.expected)
  const hits = answerable.filter((result) => result.cited.some((c) => c.documentID === result.expected!.id)).length
  const accurate = results.flatMap((result) => result.cited.filter((c) => c.documentID === result.expected?.id)).length
  const silent = unanswerable.filter((result) => !result.cited.length).length
  const report = {
    [`relevant hits@${K}`]: percent(hits, answerable.length),
    "citation accuracy": percent(accurate, cited.length),
    "no-answer cases with no citation": percent(silent, unanswerable.length),
  }
  console.log(report)
  expect(report).toEqual({
    "relevant hits@3": "3/3 (100%)",
    "citation accuracy": "3/4 (75%)",
    "no-answer cases with no citation": "2/2 (100%)",
  })
})

test("a revoked base and a removed passage show neither text nor downloads, each checked on its own", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  const secret = "Economy class is required"
  const { run, citations } = await search(ctx, made.agent.id, "economy class flights", 1)
  expect(citations).toMatchObject([{ documentID: made.flights.id, text: expect.stringContaining(secret) }])
  const readable = await ctx.bob.client.run.get(run.id)
  expect(readable.citations).toEqual(citations)

  const assertMarked = async (client: Context["bob"]["client"]) => {
    const marker = {
      knowledgeBaseID: made.policy.id,
      knowledgeBaseName: "",
      documentID: made.flights.id,
      documentName: "",
      chunkIndex: 0,
      text: "",
      unavailable: true as const,
    }
    const info = await client.run.get(run.id)
    expect(info.citations).toEqual([marker])
    const listed = (await client.run.list()).items.find((item) => item.id === run.id)
    expect(listed?.citations).toEqual([marker])
    const events = await stream(client, run.id)
    expect(events.find((event) => event.type === "tool.finished")).toMatchObject({
      citations: [marker],
      output: Evidence.WITHHELD,
    })
    expect(events.at(-1)).toMatchObject({ type: "run.finished", citations: [marker] })
    expect(JSON.stringify([info, listed, events])).not.toContain(secret)
  }

  // Revoked: the owner makes the base private. Citation and download are refused separately.
  await ctx.alice.client.knowledge.update(made.policy.id, { name: "policy", visibility: "private" })
  await assertMarked(ctx.bob.client)
  await expect(ctx.bob.client.knowledge.download(made.policy.id, made.flights.id)).rejects.toMatchObject({
    status: 404,
  })
  await expect(ctx.bob.client.knowledge.documentText(made.policy.id, made.flights.id)).rejects.toMatchObject({
    status: 404,
  })
  // Unavailable is not the same answer as nothing found.
  const revoked = await ctx.bob.client.knowledge.preview({ q: "economy", knowledgeBaseIDs: [made.policy.id] })
  expect(revoked).toEqual({ hits: [], sources: [{ knowledgeBaseID: made.policy.id, status: "unavailable" }] })
  await expect(ctx.bob.client.knowledge.index(made.policy.id)).rejects.toMatchObject({ status: 404 })

  // Restored, then the passage itself is removed: even the owner and an admin get only the marker.
  await ctx.alice.client.knowledge.update(made.policy.id, { name: "policy", visibility: "org" })
  expect((await ctx.bob.client.run.get(run.id)).citations).toEqual(citations)
  const empty = await ctx.bob.client.knowledge.preview({ q: "parental leave", knowledgeBaseIDs: [made.policy.id] })
  expect(empty).toEqual({
    hits: [],
    sources: [{ knowledgeBaseID: made.policy.id, name: "policy", status: "searched" }],
  })
  await ctx.alice.client.knowledge.removeDocument(made.policy.id, made.flights.id)
  await assertMarked(ctx.bob.client)
  await assertMarked(ctx.admin.client)
  await expect(ctx.admin.client.knowledge.download(made.policy.id, made.flights.id)).rejects.toMatchObject({
    status: 404,
  })
})

test("citations stored before revisions were recorded stay readable", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  const legacy: Knowledge.Citation = {
    knowledgeBaseID: made.policy.id,
    knowledgeBaseName: "policy",
    documentID: made.flights.id,
    documentName: "flights.txt",
    chunkIndex: 0,
    text: "Economy class is required for flights under six hours.",
  }
  const actor = { id: ctx.bob.account.id, email: ctx.bob.account.email, name: "Bob", role: "contributor" as const }
  expect(await ctx.app.knowledge.resolveCitations([legacy], actor)).toEqual([legacy])
})

test("another user's receipt and report cannot be downloaded or linked", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  const session = await ctx.alice.client.session.create({})
  const receipt = await ctx.alice.client.session.upload(session.id, text("Falcon receipt 999"), "receipt.txt")
  ctx.script.push({ text: "Filed." })
  const run = await ctx.alice.client.run.create({ agentID: made.agent.id, task: "file", sessionID: session.id })
  await stream(ctx.alice.client, run.id)
  const report = await ctx.artifacts.write(
    { filename: "report.txt", content: "Falcon total 999" },
    { runID: run.id, step: 1, callID: "call" },
  )
  expect(await (await ctx.alice.client.run.download(run.id, report.id)).text()).toBe("Falcon total 999")

  ctx.script.push({ text: "Mine." })
  const own = await ctx.bob.client.run.create({ agentID: made.agent.id, task: "mine" })
  await stream(ctx.bob.client, own.id)
  for (const id of [receipt.id, report.id]) {
    await expect(ctx.bob.client.run.download(run.id, id)).rejects.toMatchObject({ status: 404 })
    await expect(ctx.bob.client.run.download(own.id, id)).rejects.toMatchObject({ status: 404 })
    await expect(ctx.bob.client.run.download(own.id, id, { version: 1 })).rejects.toMatchObject({ status: 404 })
    await expect(ctx.bob.client.artifact.link(id, {})).rejects.toMatchObject({ status: 404 })
  }
  await expect(ctx.bob.client.run.artifacts(run.id)).rejects.toMatchObject({ status: 404 })
  expect((await ctx.bob.client.artifact.list()).items).toEqual([])
})

test("an expired artifact has no download, no link and no listing, and a link never outlives it", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  ctx.script.push({ text: "Filed." })
  const run = await ctx.alice.client.run.create({ agentID: made.agent.id, task: "file" })
  await stream(ctx.alice.client, run.id)
  ctx.clock.offset = -2 * DAY
  const report = await ctx.artifacts.write(
    { filename: "report.txt", content: "Falcon total 999" },
    { runID: run.id, step: 1, callID: "call" },
  )
  ctx.clock.offset = 0

  // Signed while retention was unlimited: the link itself is still valid when the file expires.
  const unlimited = await ctx.alice.client.artifact.link(report.id, { expiresInSeconds: 30 * 24 * 60 * 60 })
  const origin = (await ctx.alice.client.artifact.link(report.id, {})).url
  expect(origin).toContain("token=")
  const fetchLink = (url: string) => fetch(new URL(url, ctx.url))
  expect((await fetchLink(unlimited.url)).status).toBe(200)

  ctx.clock.retentionDays = 3
  const [listed] = (await ctx.alice.client.artifact.list()).items
  const capped = await ctx.alice.client.artifact.link(report.id, { expiresInSeconds: 30 * 24 * 60 * 60 })
  expect(Date.parse(capped.expiresAt)).toBe(Date.parse(listed!.createdAt) + 3 * DAY)

  ctx.clock.retentionDays = 1
  expect((await fetchLink(unlimited.url)).status).toBe(404)
  await expect(ctx.alice.client.run.download(run.id, report.id)).rejects.toMatchObject({ status: 404 })
  await expect(ctx.alice.client.artifact.link(report.id, {})).rejects.toMatchObject({ status: 404 })
  expect(await ctx.alice.client.run.artifacts(run.id)).toEqual([])
  expect((await ctx.alice.client.artifact.list()).items).toEqual([])
})

test("the context record names a knowledge source only to someone who may still read it", async () => {
  const ctx = await setup()
  const made = await corpus(ctx)
  // A recorded context window is what turns budgeting and its record on.
  const provider = await ctx.admin.client.provider.create({
    name: "Windowed",
    models: ["model-one"],
    apiKey: "test-key",
    pricing: { "model-one": { inputPerMTok: 0, outputPerMTok: 0, contextTokens: 50_000 } },
  })
  const toolbox = (await ctx.admin.client.toolbox.list()).find((item) => item.name === "knowledge")!
  const agent = await ctx.admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "windowed",
      provider: provider.id,
      tools: [{ toolbox: toolbox.id, version: toolbox.publishedVersion! }],
      knowledgeBases: [made.policy.id],
    }),
  )
  await ctx.admin.client.agent.publish(agent.id)
  const { run, events } = await search(ctx, agent.id, "economy class flights", 1)

  const passages = (streamed: Event.Streamed[]) =>
    streamed
      .flatMap((event) => (event.type === "context.selected" ? event.entries : []))
      .filter((entry) => entry.category === "knowledge" && entry.source !== "knowledge_list")
  const [shown] = passages(events)
  expect(shown).toMatchObject({
    included: true,
    source: expect.stringContaining("tool:knowledge_search:"),
    knowledge: [{ knowledgeBaseID: made.policy.id, documentID: made.flights.id, chunkIndex: 0 }],
  })

  await ctx.alice.client.knowledge.update(made.policy.id, { name: "policy", visibility: "private" })
  const revoked = await stream(ctx.bob.client, run.id)
  expect(passages(revoked)).toMatchObject([{ source: "unavailable", unavailable: true, tokens: shown!.tokens }])
  expect(JSON.stringify(revoked.filter((event) => event.type === "context.selected"))).not.toContain(made.flights.id)

  await ctx.alice.client.knowledge.update(made.policy.id, { name: "policy", visibility: "org" })
  expect(passages(await stream(ctx.bob.client, run.id))).toEqual(passages(events))
})
