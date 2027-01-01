import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Knowledge } from "@xone/contracts/knowledge"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Artifacts } from "../src/artifacts"
import { ArtifactStore } from "../src/artifact-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { KnowledgeFiles } from "../src/knowledge-files"
import { KnowledgeIndex } from "../src/knowledge-index"
import { KnowledgeStore } from "../src/knowledge-store"
import { PostgresKnowledgeStore } from "../src/knowledge-store/postgres"
import { RegistryStore } from "../src/registry-store"
import { document } from "./lib/documents"
import { adminActor, publishNative } from "./lib/native"

const OWNER = adminActor.id
const OTHER_OWNER = "usr_00000000-0000-7000-8000-000000000002"
const now = "2026-01-01T00:00:00.000Z"

const actor = (id: string, name: string): Auth.Actor => ({
  id,
  email: `${name.toLowerCase()}@test.local`,
  name,
  role: "contributor",
})

const contributor: Auth.Actor = actor(OTHER_OWNER, "Bob")
const other: Auth.Actor = actor("usr_00000000-0000-7000-8000-000000000003", "Carol")

function base(name: string, ownerID = OWNER, visibility: Knowledge.Info["visibility"] = "private") {
  return Knowledge.Info.parse({
    id: Id.create("knowledgeBase"),
    name,
    description: `${name} reference`,
    visibility,
    ownerID,
    documentCount: 0,
    createdAt: now,
    updatedAt: now,
  })
}

function documentInfo(knowledgeBaseID: string, name: string, chunks: readonly string[]) {
  const text = chunks.join("\n\n")
  return Knowledge.Document.parse({
    id: Id.create("knowledgeDocument"),
    knowledgeBaseID,
    name,
    contentType: "text/plain",
    sizeBytes: text.length,
    chars: text.length,
    chunks: chunks.length,
    uploadedAt: now,
  })
}

describe("knowledge store contract", () => {
  const databaseURL = process.env.XONE_TEST_DATABASE_URL
  if (!databaseURL) {
    console.log("Skipping the PostgreSQL knowledge store test: XONE_TEST_DATABASE_URL is not set")
  }

  const adapters: [string, boolean, () => Promise<{ store: KnowledgeStore.Store; dispose: () => Promise<void> }>][] = [
    [
      "memory",
      false,
      async () => {
        const store = KnowledgeStore.memory()
        return { store, dispose: () => store.close() }
      },
    ],
    [
      "postgres",
      !databaseURL,
      async () => {
        const database = await tmpDatabase()
        const store = await PostgresKnowledgeStore.open(database.url)
        return {
          store,
          dispose: async () => {
            await store.close()
            await database[Symbol.asyncDispose]()
          },
        }
      },
    ],
  ]

  for (const [name, skip, open] of adapters) {
    describe.skipIf(skip)(`knowledge store: ${name}`, () => {
      test("tracks indexing and writes a large document's passages and vectors in batches", async () => {
        const { store, dispose } = await open()
        try {
          const travel = await store.createBase(base("Travel", OWNER, "org"))
          // Over one batch of rows, with half a surrogate pair as a split can leave.
          const chunks = Array.from({ length: 450 }, (_, index) => `Passage ${index} \ud83e`)
          const document = { ...documentInfo(travel.id, "large.txt", chunks), indexing: "running" as const }
          await store.addDocument(document, chunks)
          expect(await store.runningDocuments()).toEqual([document])

          await store.setIndexing(document.id, { state: "failed", error: "unavailable" })
          expect(await store.getDocument(document.id)).toMatchObject({
            indexing: "failed",
            indexingError: "unavailable",
          })
          expect(await store.runningDocuments()).toEqual([])

          await store.setEmbedding(document.id, { model: "m", vectors: chunks.map((_, index) => [index, 1]) })
          expect(await store.getDocument(document.id)).not.toHaveProperty("indexing")
          expect(await store.getDocument(document.id)).not.toHaveProperty("indexingError")
          expect(await store.pendingEmbeddings("m")).toEqual([])
          expect(await store.documentChunks(document.id)).toHaveLength(450)
          // OCR replaces the passages of a document, and with them its text length.
          await store.replaceChunks({ ...document, chars: 7, chunks: 450 }, chunks)
          expect(await store.getDocument(document.id)).toMatchObject({ chars: 7 })
          await store.setEmbedding(document.id, { model: "m", vectors: chunks.map((_, index) => [index, 1]) })
          expect(
            await store.search({
              baseIDs: [travel.id],
              query: "449",
              limit: 1,
              queryVector: [1, 0],
              embeddingModel: "m",
            }),
          ).toMatchObject([{ chunkIndex: 449 }])
          expect(await store.setIndexing(Id.create("knowledgeDocument"), { state: "running" })).toBe(false)
        } finally {
          await dispose()
        }
      })

      test("keeps a document's revision with its passages, and reads documents stored without one", async () => {
        const { store, dispose } = await open()
        try {
          const travel = await store.createBase(base("Travel", OWNER, "org"))
          const legacy = documentInfo(travel.id, "legacy.txt", ["Old travel rule."])
          const current = { ...documentInfo(travel.id, "current.txt", ["New travel rule."]), revision: "a".repeat(64) }
          await store.addDocument(legacy, ["Old travel rule."])
          await store.addDocument(current, ["New travel rule."])
          expect(await store.getDocument(legacy.id)).toEqual(legacy)
          expect(await store.getDocument(current.id)).toEqual(current)
          const hits = await store.search({ baseIDs: [travel.id], query: "travel rule", limit: 5 })
          expect(hits.find((hit) => hit.documentID === current.id)?.revision).toBe(current.revision)
          expect(hits.find((hit) => hit.documentID === legacy.id)).not.toHaveProperty("revision")
        } finally {
          await dispose()
        }
      })

      test("stores bases and documents, searches ranked chunks, and cascades removals", async () => {
        const { store, dispose } = await open()
        try {
          const travel = await store.createBase(base("Travel", OWNER, "org"))
          const finance = await store.createBase(base("Finance"))
          expect((await store.listBases()).map((entry) => entry.name)).toEqual(["Finance", "Travel"])
          expect(await store.getBase(travel.id)).toEqual({ ...travel, documentCount: 0 })

          const policy = documentInfo(travel.id, "policy.txt", [
            "Domestic travel cap is 3000000 VND.",
            "Economy class is required under six hours. Travel approval is automatic.",
          ])
          const hotels = documentInfo(finance.id, "hotels.txt", ["Hotel nightly cap is 250 USD for domestic travel."])
          expect(
            await store.addDocument(policy, [
              "Domestic travel cap is 3000000 VND.",
              "Economy class is required under six hours. Travel approval is automatic.",
            ]),
          ).toEqual(policy)
          await store.addDocument(hotels, ["Hotel nightly cap is 250 USD for domestic travel."])

          expect(await store.listDocuments(travel.id)).toEqual([policy])
          expect(await store.getDocument(policy.id)).toEqual(policy)
          expect(await store.documentChunks(policy.id)).toEqual([
            "Domestic travel cap is 3000000 VND.",
            "Economy class is required under six hours. Travel approval is automatic.",
          ])
          expect((await store.getBase(travel.id))?.documentCount).toBe(1)
          const updated = await store.updateBase({
            ...travel,
            name: "Travel Policy",
            description: "Updated",
            visibility: "private",
            updatedAt: "2026-01-02T00:00:00.000Z",
          })
          expect(updated).toMatchObject({
            name: "Travel Policy",
            description: "Updated",
            visibility: "private",
            documentCount: 1,
            updatedAt: "2026-01-02T00:00:00.000Z",
          })

          const travelHits = await store.search({ baseIDs: [travel.id], query: "travel approval", limit: 5 })
          expect(travelHits).toHaveLength(2)
          expect(travelHits[0]).toMatchObject({
            knowledgeBaseID: travel.id,
            knowledgeBaseName: "Travel Policy",
            documentID: policy.id,
            documentName: "policy.txt",
            chunkIndex: 1,
          })
          expect(travelHits[0]!.score).toBeGreaterThan(travelHits[1]!.score)

          const both = await store.search({ baseIDs: [travel.id, finance.id], query: "domestic travel", limit: 2 })
          expect(both.map((hit) => hit.documentID)).toEqual([policy.id, hotels.id])
          expect(await store.search({ baseIDs: [travel.id], query: "hotel", limit: 5 })).toEqual([])
          expect(await store.search({ baseIDs: [travel.id], query: "missingword", limit: 5 })).toEqual([])
          expect(await store.search({ baseIDs: [travel.id], query: "travel", limit: 1 })).toHaveLength(1)

          expect(await store.removeDocument(finance.id, policy.id)).toBe(false)
          expect(await store.removeDocument(finance.id, hotels.id)).toBe(true)
          expect(await store.documentChunks(hotels.id)).toEqual([])
          expect(await store.removeDocument(finance.id, hotels.id)).toBe(false)

          expect(await store.removeBase(travel.id)).toBe(true)
          expect(await store.removeBase(travel.id)).toBe(false)
          expect(await store.getBase(travel.id)).toBeUndefined()
          expect(await store.getDocument(policy.id)).toBeUndefined()
          expect(await store.search({ baseIDs: [travel.id], query: "travel", limit: 5 })).toEqual([])
        } finally {
          await dispose()
        }
      })

      test("weighs rare words more and does not let a long passage win by length", async () => {
        const { store, dispose } = await open()
        try {
          const rules = await store.createBase(base("Rules"))
          const add = async (file: string, text: string) => {
            const document = documentInfo(rules.id, file, [text])
            await store.addDocument(document, [text])
            return document.id
          }
          const common = await add("common.txt", "The travel policy of the company is the travel policy.")
          const rare = await add("rare.txt", "Code ZX42 applies.")
          for (let team = 0; team < 8; team++) await add(`team-${team}.txt`, `The travel policy covers team ${team}.`)
          const long = await add("long.txt", `Parking rules. ${"Unrelated filler words here. ".repeat(40)}`)
          const short = await add("short.txt", "Parking rules.")
          const search = async (query: string) =>
            (await store.search({ baseIDs: [rules.id], query, limit: 5 })).map((hit) => hit.documentID)
          expect((await search("the travel policy ZX42"))[0]).toBe(rare)
          expect(await search("the travel policy ZX42")).toContain(common)
          expect(await search("parking")).toEqual([short, long])
        } finally {
          await dispose()
        }
      })

      test("embeds chunks, ranks vector matches and tracks pending embeddings per model", async () => {
        const { store, dispose } = await open()
        try {
          const hybrid = await store.createBase(base("Hybrid"))
          const animals = documentInfo(hybrid.id, "animals.txt", ["Feline care guide: rest and water."])
          const budget = documentInfo(hybrid.id, "budget.txt", ["Quarterly budget review."])
          await store.addDocument(animals, ["Feline care guide: rest and water."], {
            model: "embed-a",
            vectors: [[1, 0, 0]],
          })
          await store.addDocument(budget, ["Quarterly budget review."])

          expect(
            (await store.search({ baseIDs: [hybrid.id], query: "feline", limit: 5 })).map((hit) => hit.documentID),
          ).toEqual([animals.id])
          const vectorHit = await store.search({
            baseIDs: [hybrid.id],
            query: "cat",
            limit: 5,
            queryVector: [1, 0, 0],
            embeddingModel: "embed-a",
          })
          expect(vectorHit.map((hit) => hit.documentID)).toEqual([animals.id])
          expect(
            await store.search({
              baseIDs: [hybrid.id],
              query: "cat",
              limit: 5,
              queryVector: [1, 0, 0],
              embeddingModel: "embed-other",
            }),
          ).toEqual([])

          expect((await store.pendingEmbeddings("embed-a", hybrid.id)).map((entry) => entry.id)).toEqual([budget.id])
          expect((await store.pendingEmbeddings("embed-b", hybrid.id)).map((entry) => entry.id).toSorted()).toEqual(
            [animals.id, budget.id].toSorted(),
          )
          expect(await store.pendingEmbeddings("embed-a")).toHaveLength(1)

          expect(await store.setEmbedding("knd_00000000-0000-7000-8000-000000000000", undefined)).toBe(false)
          expect(await store.setEmbedding(budget.id, { model: "embed-a", vectors: [[0, 1, 0]] })).toBe(true)
          expect(await store.pendingEmbeddings("embed-a", hybrid.id)).toEqual([])
          const otherVectorHit = await store.search({
            baseIDs: [hybrid.id],
            query: "spending",
            limit: 5,
            queryVector: [0, 1, 0],
            embeddingModel: "embed-a",
          })
          expect(otherVectorHit.map((hit) => hit.documentID)).toEqual([budget.id])

          expect(await store.removeDocument(hybrid.id, budget.id)).toBe(true)
          expect(
            await store.search({
              baseIDs: [hybrid.id],
              query: "spending",
              limit: 5,
              queryVector: [0, 1, 0],
              embeddingModel: "embed-a",
            }),
          ).toEqual([])
          expect((await store.search({ baseIDs: [hybrid.id], query: "feline", limit: 5 })).length).toBe(1)
        } finally {
          await dispose()
        }
      })
    })
  }
})

test("hybrid ranking fuses keyword and vector ranks and falls back to keyword without vectors", () => {
  const candidates: KnowledgeIndex.Candidate[] = [
    {
      knowledgeBaseID: "knb_a",
      knowledgeBaseName: "Rules",
      documentID: "knd_a",
      documentName: "a.txt",
      chunkIndex: 0,
      text: "Travel policy details.",
      embedding: [1, 0],
    },
    {
      knowledgeBaseID: "knb_a",
      knowledgeBaseName: "Rules",
      documentID: "knd_b",
      documentName: "b.txt",
      chunkIndex: 0,
      text: "Feline care guide.",
      embedding: [1, 0],
    },
    {
      knowledgeBaseID: "knb_a",
      knowledgeBaseName: "Rules",
      documentID: "knd_c",
      documentName: "c.txt",
      chunkIndex: 0,
      text: "Travel approval.",
      embedding: [0, 1],
    },
  ]
  const keyword = KnowledgeIndex.rank(candidates, "travel", 5)
  // Each holds the word once, so the shorter passage scores higher.
  expect(keyword.map((hit) => hit.documentID)).toEqual(["knd_c", "knd_a"])
  expect(keyword[0]!.score).toBeGreaterThan(keyword[1]!.score)
  const hybrid = KnowledgeIndex.rank(candidates, "travel", 5, { vector: [1, 0] })
  expect(hybrid.map((hit) => hit.documentID)).toEqual(["knd_a", "knd_c", "knd_b"])
  expect(hybrid[0]!.score).toBeCloseTo(1 / 61 + 1 / 62)
  expect(hybrid[1]!.score).toBeCloseTo(1 / 61)
  expect(hybrid[2]!.score).toBeCloseTo(1 / 62)
  // A vector with a different dimension compares with no candidate, so keyword scores stay untouched.
  expect(KnowledgeIndex.rank(candidates, "travel", 5, { vector: [1, 0, 0] })).toEqual(keyword)
})

test("chunking splits long text with overlap and keeps every passage searchable", () => {
  const paragraphs = Array.from(
    { length: 80 },
    (_, index) => `Paragraph ${index} explains the travel rule number ${index}.`,
  )
  const text = paragraphs.join("\n\n")
  const chunks = KnowledgeIndex.chunk(text).map((passage) => passage.text)
  expect(chunks.length).toBeGreaterThan(1)
  expect(chunks.every((chunk) => chunk.length <= KnowledgeIndex.CHUNK_CHARS)).toBe(true)
  expect(chunks[0]).toContain("Paragraph 0")
  expect(chunks.at(-1)).toContain("Paragraph 79")
  const hits = KnowledgeIndex.rank(
    chunks.map((chunk, chunkIndex) => ({
      knowledgeBaseID: "knb_a",
      knowledgeBaseName: "Travel",
      documentID: "knd_a",
      documentName: "long.txt",
      chunkIndex,
      text: chunk,
    })),
    "travel rule number 79",
    1,
  )
  expect(hits[0]?.text).toContain("Paragraph 79")
})

test("chunking follows headings and pages, and adds only the context a passage does not say", () => {
  const manual = ["Field manual", "Safety", "Wear a helmet on the site.", "Travel", "Book trains two weeks ahead."]
  expect(KnowledgeIndex.chunk(manual.join("\n\n"), { name: "manual.txt" })).toEqual([
    {
      text: "Field manual\n\nSafety\n\nWear a helmet on the site.",
      heading: "Field manual > Safety",
      context: "manual",
    },
    {
      text: "Travel\n\nBook trains two weeks ahead.",
      heading: "Field manual > Travel",
      context: "manual\nField manual",
    },
  ])

  const markdown = "# Guide\n## Setup\nInstall it.\n```\n# not a heading\n```\n## Use\nRun it."
  expect(KnowledgeIndex.chunk(markdown).map((passage) => passage.heading)).toEqual(["Guide > Setup", "Guide > Use"])

  const long = `# Rules\n\n${"The rule applies to every trip. ".repeat(80)}`
  const pieces = KnowledgeIndex.chunk(long, { name: "r.md" })
  expect(pieces.length).toBeGreaterThan(1)
  expect(pieces.every((passage) => passage.heading === "Rules")).toBe(true)
  expect(pieces.at(-1)!.context).toBe("r\nRules")

  expect(KnowledgeIndex.chunk(["First page text.", "", "Third page text."])).toEqual([
    { text: "First page text.", page: 1 },
    { text: "Third page text.", page: 3 },
  ])
  expect(KnowledgeIndex.chunk(" \n ")).toEqual([])
})

test("reindex rebuilds passages indexed another way, and keeps the context switch", async () => {
  await using ctx = await setup()
  const base = await createBase(ctx.builder, { name: "manuals", description: "", visibility: "org" }, adminActor)
  const uploaded = await uploadDocument(
    ctx.builder,
    base.id,
    "forklift.md",
    "# Charging\n\nPlug in overnight.",
    adminActor,
  )
  expect((await ctx.builder.knowledge.search({ q: "forklift" }, adminActor))[0]).toMatchObject({
    heading: "Charging",
    text: "# Charging\n\nPlug in overnight.",
  })
  const current = (await ctx.knowledgeStore.getDocument(uploaded.id))!
  const { indexVersion: _, ...legacy } = current
  await ctx.knowledgeStore.replaceChunks({ ...legacy, chunks: 2 }, ["Plug in", "overnight."])

  expect(await ctx.builder.knowledge.reindex(base.id, adminActor)).toEqual({ result: { documents: 1, chunks: 1 } })
  expect(await ctx.knowledgeStore.getDocument(uploaded.id)).toEqual(current)
  expect(await ctx.builder.knowledge.reindex(base.id, adminActor)).toEqual({ result: { documents: 0, chunks: 0 } })

  await ctx.builder.settings.update({ ...ctx.builder.settings.get(), knowledge: { context: false } })
  expect(await ctx.builder.knowledge.reindex(base.id, adminActor)).toEqual({ result: { documents: 1, chunks: 1 } })
  expect(await ctx.builder.knowledge.search({ q: "forklift" }, adminActor)).toEqual([])
  expect(await ctx.builder.knowledge.search({ q: "charging" }, adminActor)).toHaveLength(1)
})

test("passages of a PDF carry their page, also after reindex", async () => {
  await using ctx = await setup()
  const base = await createBase(ctx.builder, { name: "pdfs", description: "", visibility: "org" }, adminActor)
  const saved = await ctx.builder.knowledge.upload(
    base.id,
    { name: "policy.pdf", contentType: "application/pdf", bytes: await document("pdf") },
    adminActor,
  )
  if (!saved || !("document" in saved)) throw new Error(JSON.stringify(saved))
  const pages = async () => (await ctx.builder.knowledge.search({ q: "economy" }, adminActor)).map((hit) => hit.page)
  expect(await pages()).toEqual([1])
  const { indexVersion: _, ...legacy } = saved.document
  await ctx.knowledgeStore.replaceChunks(legacy, ["Economy under 6 hours."])
  expect(await pages()).toEqual([undefined])
  await ctx.builder.knowledge.reindex(base.id, adminActor)
  expect(await pages()).toEqual([1])
})

async function setup(
  script: ScriptedModel.Reply[] = [],
  options: { embedder?: Model.Embedder; knowledgeStore?: KnowledgeStore.Store } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-knowledge-"))
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create(script)
  const files = FileStore.memory()
  const knowledgeStore = options.knowledgeStore ?? KnowledgeStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files,
    runs: Store.memory(),
    knowledgeStore,
    artifacts,
    native: { workspaceDir: path.join(directory, "workspace"), artifacts },
    model: scripted.model,
    ...(options.embedder === undefined ? {} : { embedder: options.embedder }),
  })
  return {
    builder,
    scripted,
    files,
    knowledgeStore,
    artifacts,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function createBase(builder: Builder.Info, input: Knowledge.Input, actor: Auth.Actor) {
  const saved = await builder.knowledge.create(Knowledge.Input.parse(input), actor)
  if (!("base" in saved)) throw new Error(JSON.stringify(saved))
  return saved.base
}

async function uploadDocument(
  builder: Builder.Info,
  knowledgeBaseID: string,
  name: string,
  content: string,
  actor: Auth.Actor,
) {
  const bytes = new TextEncoder().encode(content)
  const saved = await builder.knowledge.upload(knowledgeBaseID, { name, contentType: "text/plain", bytes }, actor)
  if (!saved || !("document" in saved)) throw new Error(JSON.stringify(saved))
  return saved.document
}

test("ingests documents, searches keyword passages and exposes them through agent tools", async () => {
  const script: ScriptedModel.Reply[] = []
  await using ctx = await setup(script)
  const travel = await createBase(
    ctx.builder,
    { name: "travel", description: "Travel rules", visibility: "org" },
    adminActor,
  )
  const pdfBytes = await document("pdf")
  const uploaded = await ctx.builder.knowledge.upload(
    travel.id,
    { name: "travel-policy.pdf", contentType: "application/pdf", bytes: pdfBytes },
    adminActor,
  )
  if (!uploaded || !("document" in uploaded)) throw new Error(JSON.stringify(uploaded))
  expect(uploaded.document).toMatchObject({
    knowledgeBaseID: travel.id,
    name: "travel-policy.pdf",
    contentType: "application/pdf",
    sizeBytes: pdfBytes.byteLength,
  })
  expect(uploaded.document.chars).toBeGreaterThan(0)
  expect(uploaded.document.chunks).toBeGreaterThan(0)
  expect(await ctx.builder.knowledge.documentText(travel.id, uploaded.document.id, adminActor)).toContain(
    "Economy under 6 hours.",
  )
  const downloaded = await ctx.builder.knowledge.download(travel.id, uploaded.document.id, adminActor)
  expect(new Uint8Array(await downloaded!.blob.arrayBuffer())).toEqual(pdfBytes)
  expect(
    await ctx.builder.knowledge.upload(
      travel.id,
      { name: "travel-policy.pdf", contentType: "application/pdf", bytes: pdfBytes },
      adminActor,
    ),
  ).toEqual({
    errors: [{ path: ["name"], message: "The knowledge base already has a document named 'travel-policy.pdf'" }],
  })
  expect(
    await ctx.builder.knowledge.upload(
      travel.id,
      { name: "broken.pdf", contentType: "application/pdf", bytes: new Uint8Array([1, 2, 3]) },
      adminActor,
    ),
  ).toMatchObject({ errors: [{ path: ["file"] }] })

  const hotels = await uploadDocument(
    ctx.builder,
    travel.id,
    "hotels.txt",
    "Hotel nightly cap is 250 USD.\n\n" + "Long notes. ".repeat(200),
    adminActor,
  )
  expect(hotels.chunks).toBeGreaterThan(1)
  expect((await ctx.builder.knowledge.get(travel.id, adminActor))?.documentCount).toBe(2)

  const hits = await ctx.builder.knowledge.search({ q: "hotel 250" }, adminActor)
  expect(hits[0]).toMatchObject({
    knowledgeBaseID: travel.id,
    knowledgeBaseName: "travel",
    documentID: hotels.id,
    documentName: "hotels.txt",
  })
  expect(hits[0]!.text).toContain("Hotel nightly cap is 250 USD")
  expect(await ctx.builder.knowledge.search({ q: "hotel", knowledgeBaseID: travel.id }, adminActor)).toHaveLength(1)

  const toolbox = await publishNative(ctx.builder, {
    name: "knowledge",
    tools: ["knowledge_search", "knowledge_read"],
  })
  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "researcher",
      tools: [{ toolbox: toolbox.id, version: toolbox.version }],
      knowledgeBases: [travel.id],
    }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const compiled = ctx.builder.engine.agents.get(saved.spec.id)!
  expect(compiled.knowledgeBases).toEqual([travel.id])
  expect(compiled.prompt).toContain("Knowledge bases you can search with the `knowledge_search` tool:")
  expect(compiled.prompt).toContain("- travel: Travel rules")
  expect(compiled.tools.map((tool) => tool.name)).toEqual(["knowledge_search", "knowledge_read"])

  script.push(
    { calls: [{ name: "knowledge_search", arguments: { query: "hotel", knowledgeBase: "travel" } }] },
    { calls: [{ name: "knowledge_read", arguments: { documentID: hotels.id } }] },
    { text: "The hotel cap is 250 USD." },
  )
  const run = await ctx.builder.engine.run({
    task: "What is the hotel cap?",
    agentID: saved.spec.id,
    userID: adminActor.id,
  })
  expect(run.status).toBe("completed")
  const events = await ctx.builder.engine.store.events(run.runID)
  const searchResult = events.find((event) => event.type === "tool.finished" && event.tool === "knowledge_search")
  expect(searchResult).toMatchObject({ type: "tool.finished", isError: false })
  expect(searchResult?.type === "tool.finished" && searchResult.output).toContain("Hotel nightly cap is 250 USD")
  expect(searchResult?.type === "tool.finished" && searchResult.output).toContain(`document ${hotels.id}`)
  const readResult = events.find((event) => event.type === "tool.finished" && event.tool === "knowledge_read")
  expect(readResult).toMatchObject({ type: "tool.finished", isError: false })
  expect(readResult?.type === "tool.finished" && readResult.output).toContain("hotels.txt")
  expect(readResult?.type === "tool.finished" && readResult.output).toContain("Hotel nightly cap is 250 USD")
  expect(searchResult).toMatchObject({
    citations: [
      expect.objectContaining({
        knowledgeBaseID: travel.id,
        knowledgeBaseName: "travel",
        documentID: hotels.id,
        documentName: "hotels.txt",
        chunkIndex: 0,
      }),
    ],
  })
  expect(await ctx.builder.engine.store.get(run.runID)).toMatchObject({
    citations: expect.arrayContaining([expect.objectContaining({ documentID: hotels.id, documentName: "hotels.txt" })]),
  })
  expect(ctx.scripted.requests[0]!.messages[0]?.content).toContain("- travel: Travel rules")

  const renamed = await ctx.builder.knowledge.update(
    travel.id,
    Knowledge.Input.parse({ name: "travel-2026", description: "New rules", visibility: "org" }),
    adminActor,
  )
  expect(renamed).toMatchObject({ base: { name: "travel-2026", description: "New rules" } })
  expect(ctx.builder.engine.agents.get(saved.spec.id)?.prompt).toContain("- travel-2026: Travel rules")

  // Removing a referenced base is refused; removing the document releases its blobs and updates the count.
  expect(await ctx.builder.knowledge.remove(travel.id, adminActor)).toEqual({
    errors: [{ path: ["id"], message: `Used by: ${saved.spec.name}` }],
  })
  expect(await ctx.builder.knowledge.removeDocument(travel.id, hotels.id, adminActor)).toBe(true)
  expect(await ctx.builder.knowledge.removeDocument(travel.id, hotels.id, adminActor)).toBe(false)
  expect(await ctx.files.get(KnowledgeFiles.keys(hotels)[0])).toBeUndefined()
  expect((await ctx.builder.knowledge.get(travel.id, adminActor))?.documentCount).toBe(1)
  await ctx.builder.agents.remove(saved.spec.id, adminActor)
  expect(await ctx.builder.knowledge.remove(travel.id, adminActor)).toBe(true)
  expect(await ctx.files.get(KnowledgeFiles.keys(uploaded.document)[0])).toBeUndefined()
  expect(await ctx.builder.knowledge.get(travel.id, adminActor)).toBeUndefined()
})

test("knowledge bases enforce owner and org visibility in the API and in run tools", async () => {
  const script: ScriptedModel.Reply[] = []
  await using ctx = await setup(script)
  const secret = await createBase(
    ctx.builder,
    { name: "secret", description: "Private plans", visibility: "private" },
    contributor,
  )
  const doc = await uploadDocument(
    ctx.builder,
    secret.id,
    "plans.txt",
    "Project Falcon budget is 999 dollars.",
    contributor,
  )

  expect((await ctx.builder.knowledge.list(contributor)).map((base) => base.id)).toEqual([secret.id])
  expect(await ctx.builder.knowledge.list(other)).toEqual([])
  // Admins may manage every base.
  expect((await ctx.builder.knowledge.list(adminActor)).map((base) => base.id)).toEqual([secret.id])
  expect(await ctx.builder.knowledge.get(secret.id, other)).toBeUndefined()
  expect(await ctx.builder.knowledge.documents(secret.id, other)).toBeUndefined()
  expect(await ctx.builder.knowledge.download(secret.id, doc.id, other)).toBeUndefined()
  expect(await ctx.builder.knowledge.documentText(secret.id, doc.id, other)).toBeUndefined()
  expect(await ctx.builder.knowledge.search({ q: "Falcon" }, other)).toEqual([])
  expect(await ctx.builder.knowledge.search({ q: "Falcon", knowledgeBaseID: secret.id }, other)).toEqual([])
  expect(await ctx.builder.knowledge.search({ q: "Falcon" }, contributor)).toMatchObject([
    { knowledgeBaseID: secret.id, documentID: doc.id },
  ])

  const input = Knowledge.Input.parse({ name: "hijack", visibility: "org" })
  await expect(ctx.builder.knowledge.update(secret.id, input, other)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )
  await expect(
    ctx.builder.knowledge.upload(
      secret.id,
      { name: "x.txt", contentType: "text/plain", bytes: new TextEncoder().encode("x") },
      other,
    ),
  ).rejects.toThrow("Only the knowledge base owner or an admin may change it")
  await expect(ctx.builder.knowledge.remove(secret.id, other)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )
  await expect(ctx.builder.knowledge.removeDocument(secret.id, doc.id, other)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )

  const shared = await createBase(
    ctx.builder,
    { name: "shared", description: "Everyone's reference", visibility: "org" },
    adminActor,
  )
  const sharedDoc = await uploadDocument(ctx.builder, shared.id, "shared.txt", "Shared travel rule.", adminActor)
  expect((await ctx.builder.knowledge.list(other)).map((base) => base.id)).toEqual([shared.id])
  expect(await ctx.builder.knowledge.search({ q: "shared travel" }, other)).toMatchObject([
    { knowledgeBaseID: shared.id, documentID: sharedDoc.id },
  ])

  const toolbox = await publishNative(ctx.builder, {
    name: "knowledge",
    tools: ["knowledge_search", "knowledge_read"],
  })
  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "planner",
      tools: [{ toolbox: toolbox.id, version: toolbox.version }],
      knowledgeBases: [secret.id],
    }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  expect(ctx.builder.engine.agents.get(saved.spec.id)?.knowledgeBases).toEqual([secret.id])

  script.push(
    { calls: [{ name: "knowledge_search", arguments: { query: "Falcon" } }] },
    { text: "The budget is 999 dollars." },
    { calls: [{ name: "knowledge_search", arguments: { query: "Falcon" } }] },
    { text: "I cannot access that." },
  )
  const owned = await ctx.builder.engine.run({
    task: "What is the Falcon budget?",
    agentID: saved.spec.id,
    userID: contributor.id,
  })
  expect(owned.status).toBe("completed")
  const ownedEvents = await ctx.builder.engine.store.events(owned.runID)
  expect(
    ownedEvents.find((event) => event.type === "tool.finished" && event.tool === "knowledge_search"),
  ).toMatchObject({ isError: false })
  const ownedResult = ownedEvents.find((event) => event.type === "tool.finished" && event.tool === "knowledge_search")
  expect(ownedResult?.type === "tool.finished" && ownedResult.output).toContain("Project Falcon budget is 999 dollars.")

  const denied = await ctx.builder.engine.run({
    task: "What is the Falcon budget?",
    agentID: saved.spec.id,
    userID: other.id,
  })
  expect(denied.status).toBe("completed")
  const deniedEvents = await ctx.builder.engine.store.events(denied.runID)
  const deniedResult = deniedEvents.find((event) => event.type === "tool.finished" && event.tool === "knowledge_search")
  expect(deniedResult).toMatchObject({ type: "tool.finished", isError: true })
  expect(deniedResult?.type === "tool.finished" && deniedResult.output).toContain(
    "No knowledge bases are available for this run.",
  )

  // An unknown knowledge base reference is a field error, not a broken agent.
  const bad = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "broken",
      knowledgeBases: ["knb_00000000-0000-7000-8000-000000000000"],
    }),
    adminActor,
  )
  expect(bad).toEqual({
    errors: [
      { path: ["knowledgeBases", 0], message: "Unknown knowledge base 'knb_00000000-0000-7000-8000-000000000000'" },
    ],
  })
})

test("promotes a run artifact into a knowledge base with extraction, indexing and access checks", async () => {
  const script: ScriptedModel.Reply[] = []
  await using ctx = await setup(script)
  const base = await createBase(ctx.builder, { name: "research", description: "Briefs", visibility: "org" }, adminActor)
  const writer = await ctx.builder.agents.create(AgentSpec.Input.parse({ name: "writer" }), adminActor)
  if (!("spec" in writer)) throw new Error(JSON.stringify(writer))
  script.push({ text: "Ready." })
  const run = await ctx.builder.engine.run({
    task: "Write a brief",
    agentID: writer.spec.id,
    userID: adminActor.id,
  })
  expect(run.status).toBe("completed")
  const artifact = await ctx.artifacts.write(
    {
      filename: "brief.md",
      content: "# Travel\n\nEconomy class is required under six hours.",
    },
    { runID: run.runID, step: 1, callID: "c" },
  )
  const [saved] = await ctx.artifacts.list(run.runID)
  expect(saved?.id).toBe(artifact.id)

  const promoted = await ctx.builder.knowledge.promote(
    base.id,
    { artifactID: artifact.id, name: "travel-brief" },
    adminActor,
  )
  if (!promoted || !("document" in promoted)) throw new Error(JSON.stringify(promoted))
  expect(promoted.document).toMatchObject({
    knowledgeBaseID: base.id,
    name: "travel-brief",
    contentType: "text/plain; charset=utf-8",
    chunks: 1,
  })
  expect(await ctx.builder.knowledge.documentText(base.id, promoted.document.id, adminActor)).toContain(
    "Economy class is required under six hours.",
  )
  expect(await ctx.builder.knowledge.search({ q: "economy brief" }, adminActor)).toMatchObject([
    { knowledgeBaseID: base.id, documentID: promoted.document.id, documentName: "travel-brief" },
  ])
  // Promoting copies the bytes into the knowledge store; the source artifact stays readable.
  expect(await (await ctx.artifacts.download(run.runID, artifact.id))!.blob.text()).toContain("# Travel")

  expect(await ctx.builder.knowledge.promote(base.id, { artifactID: artifact.id }, adminActor)).toMatchObject({
    document: { name: "brief.md" },
  })
  expect(
    await ctx.builder.knowledge.promote(base.id, { artifactID: artifact.id, name: "travel-brief" }, adminActor),
  ).toEqual({
    errors: [{ path: ["name"], message: "The knowledge base already has a document named 'travel-brief'" }],
  })

  const otherBase = await createBase(
    ctx.builder,
    { name: "other", description: "Private notes", visibility: "private" },
    contributor,
  )
  // A caller cannot promote another user's artifact, even into a base they manage.
  expect(await ctx.builder.knowledge.promote(otherBase.id, { artifactID: artifact.id }, contributor)).toBeUndefined()
  await expect(ctx.builder.knowledge.promote(base.id, { artifactID: artifact.id }, contributor)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )
  expect(await ctx.builder.knowledge.promote(base.id, { artifactID: Id.create("run") }, adminActor)).toBeUndefined()
})

test("embeds knowledge documents for hybrid search, supports keyword-only mode and reindexes existing chunks", async () => {
  const embedder: Model.Embedder = {
    id: "test-embed",
    async embed(texts) {
      return texts.map((text) =>
        /cat|feline/i.test(text) ? [1, 0, 0] : /budget|money|spending|funds/i.test(text) ? [0, 1, 0] : [0, 0, 1],
      )
    },
  }
  const knowledgeStore = KnowledgeStore.memory()
  await using first = await setup([], { knowledgeStore })
  const base = await createBase(first.builder, { name: "hybrid", description: "", visibility: "org" }, adminActor)
  const animals = await uploadDocument(
    first.builder,
    base.id,
    "animals.txt",
    "Feline care guide: rest and fresh water.",
    adminActor,
  )
  expect(await first.builder.knowledge.search({ q: "cat" }, adminActor)).toEqual([])

  await using ctx = await setup([], { knowledgeStore, embedder })
  // Uploaded before an embedder existed, so the document stays keyword-only until reindexed.
  expect(await ctx.builder.knowledge.search({ q: "cat" }, adminActor)).toEqual([])
  expect(await ctx.builder.knowledge.reindex(base.id, adminActor)).toEqual({
    result: { model: "test-embed", documents: 1, chunks: 1 },
  })
  expect(await ctx.builder.knowledge.search({ q: "cat" }, adminActor)).toMatchObject([
    { knowledgeBaseID: base.id, documentID: animals.id, documentName: "animals.txt" },
  ])
  expect(await ctx.builder.knowledge.search({ q: "cat", mode: "keyword" }, adminActor)).toEqual([])
  expect(await ctx.builder.knowledge.search({ q: "feline" }, adminActor)).toMatchObject([{ documentID: animals.id }])

  // New uploads are embedded in the background, and reindex skips documents already embedded by the active model.
  const budget = await uploadDocument(ctx.builder, base.id, "budget.txt", "Quarterly money plan.", adminActor)
  await ctx.builder.knowledge.settled()
  expect((await ctx.builder.knowledge.search({ q: "spending" }, adminActor))[0]).toMatchObject({
    documentID: budget.id,
  })
  expect(await ctx.builder.knowledge.reindex(base.id, adminActor)).toEqual({
    result: { model: "test-embed", documents: 0, chunks: 0 },
  })
  await expect(ctx.builder.knowledge.reindex(base.id, other)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )
})

test("an upload returns before its vectors are made, and a failure can be retried", async () => {
  const gate = Promise.withResolvers<void>()
  let broken = true
  const embedder: Model.Embedder = {
    id: "slow-embed",
    async embed(texts) {
      await gate.promise
      if (broken) throw new Error("embeddings unavailable")
      return texts.map(() => [1, 0])
    },
  }
  await using ctx = await setup([], { embedder })
  const base = await createBase(ctx.builder, { name: "slow", description: "", visibility: "org" }, adminActor)
  const uploaded = await uploadDocument(ctx.builder, base.id, "notes.txt", "Some notes.", adminActor)
  const state = async () => (await ctx.builder.knowledge.index(base.id, adminActor))!.documents[0]

  expect(uploaded.indexing).toBe("running")
  expect(await state()).toMatchObject({ embedding: "indexing" })
  expect(await ctx.builder.knowledge.search({ q: "notes", mode: "keyword" }, adminActor)).toHaveLength(1)
  // Other writes do not wait for the embedding model.
  await createBase(ctx.builder, { name: "meanwhile", description: "", visibility: "org" }, adminActor)

  gate.resolve()
  await ctx.builder.knowledge.settled()
  expect(await state()).toMatchObject({ embedding: "failed", error: "embeddings unavailable" })

  await expect(ctx.builder.knowledge.retryIndexing(base.id, uploaded.id, other)).rejects.toThrow(
    "Only the knowledge base owner or an admin may change it",
  )
  broken = false
  expect(await ctx.builder.knowledge.retryIndexing(base.id, uploaded.id, adminActor)).toMatchObject({
    document: { id: uploaded.id, indexing: "running" },
  })
  await ctx.builder.knowledge.settled()
  expect(await state()).toMatchObject({ embedding: "indexed" })
  expect(await state()).not.toHaveProperty("error")
  expect(await ctx.knowledgeStore.getDocument(uploaded.id)).not.toHaveProperty("indexing")
})

test("embeds a large document in several requests, and a new process finishes what another left", async () => {
  const knowledgeStore = KnowledgeStore.memory()
  const stuck: Model.Embedder = { id: "test-embed", embed: () => new Promise<number[][]>(() => {}) }
  await using first = await setup([], { knowledgeStore, embedder: stuck })
  const base = await createBase(first.builder, { name: "large", description: "", visibility: "org" }, adminActor)
  const uploaded = await uploadDocument(first.builder, base.id, "large.txt", "Long notes. ".repeat(12_000), adminActor)
  expect(uploaded.chunks).toBeGreaterThan(96)

  const requests: number[] = []
  const embedder: Model.Embedder = {
    id: "test-embed",
    async embed(texts) {
      requests.push(texts.length)
      return texts.map(() => [1, 0])
    },
  }
  await using second = await setup([], { knowledgeStore, embedder })
  await second.builder.knowledge.settled()

  expect(requests.length).toBeGreaterThan(1)
  expect(Math.max(...requests)).toBe(96)
  expect(requests.reduce((total, count) => total + count, 0)).toBe(uploaded.chunks)
  expect(await knowledgeStore.getDocument(uploaded.id)).not.toHaveProperty("indexing")
  expect(await knowledgeStore.pendingEmbeddings("test-embed")).toEqual([])
})

describe.skipIf(!process.env.XONE_TEST_DATABASE_URL)("knowledge search in PostgreSQL", () => {
  test("ranks exactly as the memory adapter does", async () => {
    await using database = await tmpDatabase()
    const postgres = await PostgresKnowledgeStore.open(database.url)
    const memory = KnowledgeStore.memory()
    try {
      const travel = base("Travel")
      const other = base("Other")
      const corpus: [string, string[], number[][] | undefined][] = [
        [
          "a.txt",
          ["Travel travel travel.", "Hotel and travel rules."],
          [
            [1, 0, 0],
            [0.6, 0.8, 0],
          ],
        ],
        // The same passage and vector twice over: ties break by document and chunk.
        [
          "b.txt",
          ["Hotel and travel rules.", "Hotel and travel rules."],
          [
            [0.6, 0.8, 0],
            [0.6, 0.8, 0],
          ],
        ],
        ["vi.txt", ["CHÍNH SÁCH công tác ĐÀ NẴNG: per-diem 3.5, cost_center a@b.com"], [[0, 1, 0]]],
        // A zero vector and one of another size are never compared.
        [
          "odd.txt",
          ["Unrelated text.", "More unrelated text."],
          [
            [0, 0, 0],
            [0, 0, 0],
          ],
        ],
        ["short.txt", ["Another unrelated passage."], [[1, 0]]],
        ["long.txt", [`Travel rules. ${"The office and the hotel are open. ".repeat(30)}`, "!?"], undefined],
        // One word as long as a chunk, in three bytes a letter: more than the index takes whole.
        ["cjk.txt", [Array.from({ length: 1200 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join("")], undefined],
      ]
      for (const store of [memory, postgres]) {
        await store.createBase(travel)
        await store.createBase(other)
      }
      for (const [name, chunks, vectors] of corpus) {
        const document = documentInfo(travel.id, name, chunks)
        for (const store of [memory, postgres])
          await store.addDocument(document, chunks, vectors && { model: "embed-a", vectors })
      }
      const placed = [
        { text: "Rules apply.", heading: "Travel > Hotel", page: 2, context: "Travel policy\nHotel" },
        { text: "Rules apply.", context: "Office" },
      ]
      const guide = documentInfo(travel.id, "guide.txt", ["Rules apply.", "Rules apply."])
      for (const store of [memory, postgres]) await store.addDocument(guide, placed)
      expect(await postgres.documentPassages(guide.id)).toEqual(placed)
      const elsewhere = documentInfo(other.id, "elsewhere.txt", ["Travel hotel."])
      for (const store of [memory, postgres]) await store.addDocument(elsewhere, ["Travel hotel."])

      const queries = [
        "travel",
        "hotel travel travel",
        "chính sách đà nẵng",
        "per diem 3 5 cost center",
        "the travel and hotel rules of the office",
        "nothing",
        "!?",
      ]
      const vectors = [undefined, [1, 0, 0], [0, 1, 0], [0, 0, 0], [1, 0]]
      for (const query of queries)
        for (const queryVector of vectors)
          for (const limit of [0, 2, 20]) {
            const input = {
              baseIDs: [travel.id],
              query,
              limit,
              ...(queryVector ? { queryVector, embeddingModel: "embed-a" } : {}),
            }
            expect({ input, hits: await postgres.search(input) }).toEqual({ input, hits: await memory.search(input) })
          }
      expect(await postgres.search({ baseIDs: [travel.id], query: "đà", limit: 5 })).toHaveLength(1)
    } finally {
      await postgres.close()
    }
  })

  test("upgrades passages and embeddings stored before search moved into the database", async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      const { scope, steps } = PostgresKnowledgeStore.migration
      await Migrations.applyAll(sql, [{ scope, steps: steps.slice(0, 3) }])
      const travel = base("Travel")
      const document = documentInfo(travel.id, "old.txt", ["Old travel rule.", "Đà Nẵng hotels.", "Empty vector."])
      await sql`INSERT INTO knowledge_base (id, name, visibility, owner_id)
        VALUES (${travel.id}, ${travel.name}, ${travel.visibility}, ${travel.ownerID})`
      await sql`INSERT INTO knowledge_document (id, knowledge_base_id, name, content_type, size_bytes, chars, chunk_count)
        VALUES (${document.id}, ${travel.id}, ${document.name}, ${document.contentType}, 1, 1, 3)`
      for (const [index, text, embedding] of [
        [0, "Old travel rule.", "[1, 0]"],
        [1, "Đà Nẵng hotels.", null],
        [2, "Empty vector.", "[]"],
      ] as const)
        await sql`INSERT INTO knowledge_chunk
          (document_id, knowledge_base_id, chunk_index, text, embedding_model, embedding)
          VALUES (${document.id}, ${travel.id}, ${index}, ${text}, 'embed-a', ${embedding}::text::jsonb)`

      await Migrations.applyAll(sql, [PostgresKnowledgeStore.migration])

      const store = PostgresKnowledgeStore.connect(sql)
      const indexes = async (query: string, queryVector?: number[]) =>
        (await store.search({ baseIDs: [travel.id], query, limit: 5, queryVector, embeddingModel: "embed-a" })).map(
          (hit) => hit.chunkIndex,
        )
      expect(await indexes("đà nẵng")).toEqual([1])
      expect(await indexes("unmatched", [1, 0])).toEqual([0])

      // Old passages can be swapped for new ones, which are searched with their context.
      const stored = (await store.getDocument(document.id))!
      expect(stored).not.toHaveProperty("indexVersion")
      const next = { ...stored, chunks: 1, indexVersion: "2+context" }
      expect(await store.replaceChunks(next, [{ text: "New rule.", page: 1, context: "Handbook" }])).toBe(true)
      expect(await store.getDocument(document.id)).toEqual(next)
      expect(await indexes("handbook")).toEqual([0])
      expect(await indexes("đà nẵng")).toEqual([])
    } finally {
      await sql.close()
    }
  })
})
