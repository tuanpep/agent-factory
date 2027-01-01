import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(script: ScriptedModel.Reply[] = [], options: { embedder?: Model.Embedder } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-knowledge-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files,
    artifacts,
    identity,
    runs: Store.memory(),
    knowledgeStore: KnowledgeStore.memory(),
    model: ScriptedModel.create(script).model,
    ...(options.embedder === undefined ? {} : { embedder: options.embedder }),
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), permission: { "*": "allow" } })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { app, url, identity, admin, client: admin.client, artifacts: application.artifacts }
}

test("knowledge HTTP API ingests, searches, downloads and enforces visibility", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.knowledge.create({
    name: "travel",
    description: "Travel rules",
    visibility: "org",
  })
  expect(created).toMatchObject({ name: "travel", description: "Travel rules", visibility: "org", documentCount: 0 })
  expect((await ctx.admin.client.knowledge.list()).map((base) => base.id)).toEqual([created.id])
  expect((await ctx.admin.client.knowledge.get(created.id)).name).toBe("travel")

  const file = new Blob(["Economy under six hours.\n\nDomestic cap is 3000000 VND."], { type: "text/plain" })
  const document = await ctx.admin.client.knowledge.upload(created.id, file, "policy.txt")
  expect(document).toMatchObject({ knowledgeBaseID: created.id, name: "policy.txt", chunks: 1 })
  expect((await ctx.admin.client.knowledge.get(created.id)).documentCount).toBe(1)
  expect((await ctx.admin.client.knowledge.documents(created.id)).map((entry) => entry.id)).toEqual([document.id])
  expect(await (await ctx.admin.client.knowledge.download(created.id, document.id)).text()).toContain(
    "Domestic cap is 3000000 VND.",
  )
  expect(await ctx.admin.client.knowledge.documentText(created.id, document.id)).toEqual({
    text: "Economy under six hours.\n\nDomestic cap is 3000000 VND.",
  })
  expect(await ctx.admin.client.knowledge.search({ q: "domestic cap" })).toMatchObject([
    {
      knowledgeBaseID: created.id,
      knowledgeBaseName: "travel",
      documentID: document.id,
      documentName: "policy.txt",
      text: "Economy under six hours.\n\nDomestic cap is 3000000 VND.",
    },
  ])
  expect(
    await ctx.admin.client.knowledge.search({ q: "domestic", knowledgeBaseID: created.id, limit: 1 }),
  ).toHaveLength(1)

  await expect(ctx.admin.client.knowledge.upload(created.id, new Blob([]), "empty.txt")).rejects.toMatchObject({
    status: 400,
  })
  await expect(
    ctx.admin.client.knowledge.upload(created.id, new Blob(["x"], { type: "text/plain" }), "policy.txt"),
  ).rejects.toMatchObject({ status: 400 })

  // Org-visible bases are readable by contributors, who still cannot change them.
  const contributor = await userSession(ctx.url, ctx.identity, { email: "bob@test.local", name: "Bob" })
  expect((await contributor.client.knowledge.list()).map((base) => base.id)).toEqual([created.id])
  expect(await contributor.client.knowledge.search({ q: "economy" })).toHaveLength(1)
  expect(await (await contributor.client.knowledge.download(created.id, document.id)).text()).toContain("Economy")
  await expect(
    contributor.client.knowledge.update(created.id, { name: "travel", visibility: "private" }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    contributor.client.knowledge.upload(created.id, new Blob(["x"], { type: "text/plain" }), "other.txt"),
  ).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.knowledge.remove(created.id)).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.knowledge.removeDocument(created.id, document.id)).rejects.toMatchObject({
    status: 403,
  })

  const privateBase = await contributor.client.knowledge.create({ name: "private", description: "Only Bob" })
  const privateDocument = await contributor.client.knowledge.upload(
    privateBase.id,
    new Blob(["Falcon budget is 999 dollars."], { type: "text/plain" }),
    "falcon.txt",
  )
  expect((await contributor.client.knowledge.list()).map((base) => base.id).sort()).toEqual(
    [created.id, privateBase.id].sort(),
  )
  const carol = await userSession(ctx.url, ctx.identity, { email: "carol@test.local", name: "Carol" })
  expect((await carol.client.knowledge.list()).map((base) => base.id)).toEqual([created.id])
  await expect(carol.client.knowledge.get(privateBase.id)).rejects.toMatchObject({ status: 404 })
  await expect(carol.client.knowledge.documents(privateBase.id)).rejects.toMatchObject({ status: 404 })
  await expect(carol.client.knowledge.download(privateBase.id, privateDocument.id)).rejects.toMatchObject({
    status: 404,
  })
  await expect(carol.client.knowledge.documentText(privateBase.id, privateDocument.id)).rejects.toMatchObject({
    status: 404,
  })
  expect(await carol.client.knowledge.search({ q: "Falcon" })).toEqual([])
  await expect(carol.client.knowledge.update(privateBase.id, { name: "stolen" })).rejects.toMatchObject({ status: 403 })
  await expect(carol.client.knowledge.remove(privateBase.id)).rejects.toMatchObject({ status: 403 })

  expect(
    await ctx.admin.client.knowledge.update(privateBase.id, { name: "private-2026", visibility: "private" }),
  ).toMatchObject({ id: privateBase.id, name: "private-2026" })
  expect(await contributor.client.knowledge.removeDocument(privateBase.id, privateDocument.id)).toBe(undefined)
  expect((await contributor.client.knowledge.documents(privateBase.id)).length).toBe(0)
  expect(await contributor.client.knowledge.remove(privateBase.id)).toBe(undefined)
  await expect(carol.client.knowledge.get(privateBase.id)).rejects.toMatchObject({ status: 404 })
})

test("an agent run searches attached knowledge bases through the HTTP-created tools", async () => {
  const script: ScriptedModel.Reply[] = []
  const ctx = await setup(script)
  const base = await ctx.admin.client.knowledge.create({ name: "handbook", visibility: "org" })
  const uploaded = await ctx.admin.client.knowledge.upload(
    base.id,
    new Blob(["The travel handbook allows economy flights under six hours."], { type: "text/plain" }),
    "handbook.txt",
  )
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
      knowledgeBases: [base.id],
    }),
  )
  expect(agent.knowledgeBases).toEqual([base.id])

  script.push(
    { calls: [{ name: "knowledge_search", arguments: { query: "economy flights" } }] },
    { calls: [{ name: "knowledge_read", arguments: { documentID: uploaded.id, limit: 1000 } }] },
    { text: "Economy is allowed under six hours." },
  )
  const run = await ctx.admin.client.run.create({ task: "What does the handbook allow?" })
  const events: Event.Streamed[] = []
  await ctx.admin.client.run.events(run.id, {
    onEvent(event) {
      events.push(event)
      if (event.type === "permission.asked") void ctx.admin.client.permission.reply(event.request.id, "once")
    },
  })
  expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "completed" })
  const finished = events.filter((event) => event.type === "tool.finished")
  expect(finished.find((event) => event.tool === "knowledge_search")).toMatchObject({ isError: false })
  const search = finished.find((event) => event.tool === "knowledge_search")
  expect(search?.type === "tool.finished" && search.output).toContain("economy flights under six hours")
  const read = finished.find((event) => event.tool === "knowledge_read")
  expect(read?.type === "tool.finished" && read.output).toContain("handbook.txt")
  expect(
    events.find((event) => event.type === "run.finished" && event.answer === "Economy is allowed under six hours."),
  ).toBeDefined()
  expect((await ctx.admin.client.knowledge.documents(base.id)).map((document) => document.id)).toEqual([uploaded.id])
})

test("knowledge hybrid search and reindex expose embeddings through the HTTP API", async () => {
  const embedder: Model.Embedder = {
    id: "http-embed",
    async embed(texts) {
      return texts.map((text) => (/cat|feline/i.test(text) ? [1, 0] : [0, 1]))
    },
  }
  const ctx = await setup([], { embedder })
  const base = await ctx.admin.client.knowledge.create({ name: "pets", visibility: "org" })
  const uploaded = await ctx.admin.client.knowledge.upload(
    base.id,
    new Blob(["Feline care is simple."], { type: "text/plain" }),
    "pets.txt",
  )
  expect(await ctx.admin.client.knowledge.search({ q: "cat", limit: 5 })).toMatchObject([
    { knowledgeBaseID: base.id, documentID: uploaded.id, documentName: "pets.txt" },
  ])
  expect(await ctx.admin.client.knowledge.search({ q: "cat", mode: "keyword" })).toEqual([])
  expect(await ctx.admin.client.knowledge.reindex(base.id)).toEqual({ model: "http-embed", documents: 0, chunks: 0 })

  const contributor = await userSession(ctx.url, ctx.identity, { email: "bob@test.local", name: "Bob" })
  await expect(contributor.client.knowledge.reindex(base.id)).rejects.toMatchObject({ status: 403 })
  await expect(ctx.admin.client.knowledge.reindex(Id.create("knowledgeBase"))).rejects.toMatchObject({ status: 404 })
})

test("knowledge base IDs and routes stay authenticated and scoped", async () => {
  const ctx = await setup()
  const raw = await fetch(`${ctx.url}/api/knowledge`)
  expect(raw.status).toBe(401)
  const missing = await ctx.admin.client.knowledge.get(Id.create("knowledgeBase")).catch((cause: unknown) => cause)
  expect(missing).toMatchObject({ status: 404 })
  const noEmbedder = await ctx.admin.client.knowledge.create({ name: "keyword-only" })
  expect(await ctx.admin.client.knowledge.reindex(noEmbedder.id)).toEqual({ documents: 0, chunks: 0 })
})

test("promoting a run artifact to knowledge copies, indexes and enforces access", async () => {
  const script: ScriptedModel.Reply[] = []
  const ctx = await setup(script)
  const base = await ctx.admin.client.knowledge.create({ name: "research", visibility: "org" })
  const toolbox = await ctx.admin.client.toolbox.create({
    name: "writer",
    prefix: "writer",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await ctx.admin.client.toolbox.publish(toolbox.id, {})
  await ctx.admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "writer",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
    }),
  )
  script.push(
    {
      calls: [
        {
          name: "write_file",
          arguments: { filename: "brief.md", content: "Domestic travel cap is 3000000 VND." },
        },
      ],
    },
    { text: "Wrote the brief." },
  )
  const run = await ctx.admin.client.run.create({ task: "Write a brief" })
  await ctx.admin.client.run.events(run.id, {
    onEvent(event) {
      if (event.type === "permission.asked") void ctx.admin.client.permission.reply(event.request.id, "once")
    },
  })
  const [artifact] = await ctx.admin.client.run.artifacts(run.id)
  if (!artifact) throw new Error("The run produced no artifact")

  expect(await ctx.admin.client.knowledge.promote(base.id, { artifactID: artifact.id })).toMatchObject({
    knowledgeBaseID: base.id,
    name: "brief.md",
    contentType: "text/plain; charset=utf-8",
  })
  expect(await ctx.admin.client.knowledge.search({ q: "domestic cap" })).toMatchObject([
    { knowledgeBaseID: base.id, documentName: "brief.md", text: expect.any(String) },
  ])
  await expect(ctx.admin.client.knowledge.promote(base.id, { artifactID: artifact.id })).rejects.toMatchObject({
    status: 400,
  })
  await expect(ctx.admin.client.knowledge.promote(base.id, { artifactID: Id.create("run") })).rejects.toMatchObject({
    status: 404,
  })
  await expect(
    ctx.admin.client.knowledge.promote(base.id, { artifactID: artifact.id, name: "../bad" }),
  ).rejects.toMatchObject({ status: 400 })

  const contributor = await userSession(ctx.url, ctx.identity, { email: "bob@test.local", name: "Bob" })
  // Org bases are readable but only their owner or an admin may add documents.
  await expect(contributor.client.knowledge.promote(base.id, { artifactID: artifact.id })).rejects.toMatchObject({
    status: 403,
  })
  const privateBase = await contributor.client.knowledge.create({ name: "private", description: "Bob" })
  // Another user's artifact is not readable, even into a base the caller owns.
  await expect(contributor.client.knowledge.promote(privateBase.id, { artifactID: artifact.id })).rejects.toMatchObject(
    { status: 404 },
  )
  // The promoted bytes are independent of the source artifact.
  await ctx.artifacts.deleteRuns([run.id])
  expect(
    await (
      await contributor.client.knowledge.download(
        base.id,
        (await contributor.client.knowledge.documents(base.id))[0]!.id,
      )
    ).text(),
  ).toContain("3000000")
})

test("an upload answers while indexing and a failed document can be retried over HTTP", async () => {
  let broken = true
  const ctx = await setup([], {
    embedder: {
      id: "test-embed",
      async embed(texts) {
        if (broken) throw new Error("embeddings unavailable")
        return texts.map(() => [1, 0])
      },
    },
  })
  const base = await ctx.client.knowledge.create({ name: "async", description: "", visibility: "private" })
  const uploaded = await ctx.client.knowledge.upload(base.id, new Blob(["Some notes."]), "notes.txt")
  expect(uploaded.indexing).toBe("running")
  await ctx.app.knowledge.settled()
  expect((await ctx.client.knowledge.documents(base.id))[0]).toMatchObject({
    indexing: "failed",
    indexingError: "embeddings unavailable",
  })

  const contributor = await userSession(ctx.url, ctx.identity, { email: "eve@test.local", name: "Eve" })
  await expect(contributor.client.knowledge.retryIndexing(base.id, uploaded.id)).rejects.toMatchObject({ status: 403 })
  await expect(ctx.client.knowledge.retryIndexing(base.id, Id.create("knowledgeDocument"))).rejects.toMatchObject({
    status: 404,
  })
  broken = false
  expect((await ctx.client.knowledge.retryIndexing(base.id, uploaded.id)).indexing).toBe("running")
  await ctx.app.knowledge.settled()
  expect((await ctx.client.knowledge.index(base.id)).documents[0]).toMatchObject({ embedding: "indexed" })
})
