import { describe, expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"
import { Knowledge as KnowledgeContract } from "@xone/contracts/knowledge"

import { Knowledge } from "../src/knowledge"
import { call } from "./lib/project"

const baseID = Id.create("knowledgeBase")
const otherBaseID = Id.create("knowledgeBase")
const documentID = Id.create("knowledgeDocument")

function fakeStore() {
  const calls: { query?: string; baseIDs: readonly string[]; userID?: string }[] = []
  const document = KnowledgeContract.Document.parse({
    id: documentID,
    knowledgeBaseID: baseID,
    name: "travel-policy.txt",
    contentType: "text/plain",
    sizeBytes: 80,
    chars: 80,
    chunks: 2,
    uploadedAt: "2026-01-01T00:00:00.000Z",
  })
  const store: Knowledge.Store = {
    async list({ baseIDs, userID }) {
      calls.push({ baseIDs, ...(userID === undefined ? {} : { userID }) })
      return [
        { id: baseID, name: "Travel", description: "Travel rules" },
        { id: otherBaseID, name: "Finance", description: "Finance rules" },
      ].filter((base) => baseIDs.includes(base.id))
    },
    async search(input) {
      calls.push({
        query: input.query,
        baseIDs: input.baseIDs,
        ...(input.userID === undefined ? {} : { userID: input.userID }),
      })
      return input.baseIDs.includes(baseID) && input.query.toLowerCase().includes("travel")
        ? [
            {
              knowledgeBaseID: baseID,
              knowledgeBaseName: "Travel",
              documentID,
              documentName: "travel-policy.txt",
              chunkIndex: 0,
              score: 1001,
              text: "Economy under six hours.",
            },
          ]
        : []
    },
    async read({ baseIDs, documentID: id }) {
      return baseIDs.includes(baseID) && id === documentID
        ? {
            document,
            knowledgeBaseName: "Travel",
            chunks: ["Economy under six hours.", "Domestic cap is 3000000 VND."],
          }
        : undefined
    },
  }
  return { store, calls }
}

describe("knowledge tools", () => {
  test("searches attached bases, filters by base name and formats passages as data", async () => {
    const { store, calls } = fakeStore()
    const tools = Knowledge.tools({ store })
    expect(tools.map((tool) => [tool.name, tool.readOnly ?? false])).toEqual([
      ["knowledge_search", true],
      ["knowledge_read", true],
    ])
    const context = { userID: "usr_alice", knowledgeBases: [baseID, otherBaseID] }
    const found = await call(tools, "knowledge_search", { query: "travel", knowledgeBase: "Travel" }, context)
    expect(found.isError).toBe(false)
    expect(found.output).toContain("[1] Travel / travel-policy.txt")
    expect(found.output).toContain(`document ${documentID}`)
    expect(found.output).toContain("Economy under six hours.")
    expect(found.citations).toEqual([
      {
        knowledgeBaseID: baseID,
        knowledgeBaseName: "Travel",
        documentID,
        documentName: "travel-policy.txt",
        chunkIndex: 0,
        text: "Economy under six hours.",
        passage: `${documentID}#0`,
        source: `knowledge/${baseID}/${documentID}`,
      },
    ])
    expect(calls.at(-1)).toMatchObject({ baseIDs: [baseID], userID: "usr_alice" })

    expect((await call(tools, "knowledge_search", { query: "finance" }, context)).output).toBe(
      "No matching knowledge base passages.",
    )
    expect((await call(tools, "knowledge_search", { query: "travel" }, { knowledgeBases: [] })).isError).toBe(true)
    const missing = await call(tools, "knowledge_search", { query: "travel", knowledgeBase: "Unknown" }, context)
    expect(missing.isError).toBe(true)
    expect(missing.output).toContain("Available: Travel, Finance")
    expect((await call(Knowledge.tools(), "knowledge_search", { query: "travel" }, context)).isError).toBe(true)
  })

  test("reads a document in pages and refuses documents outside the attached bases", async () => {
    const { store, calls } = fakeStore()
    const tools = Knowledge.tools({ store })
    const context = { knowledgeBases: [baseID] }
    const first = await call(tools, "knowledge_read", { documentID, limit: 20 }, context)
    expect(first.isError).toBe(false)
    expect(first.output).toContain("travel-policy.txt")
    expect(first.output).toContain("Economy under six ho")
    expect(first.output).toContain("Characters 0-20 of")
    expect(first.output).toContain("Call again with offset 20")
    expect(first.citations).toEqual([
      {
        knowledgeBaseID: baseID,
        knowledgeBaseName: "Travel",
        documentID,
        documentName: "travel-policy.txt",
        chunkIndex: 0,
        text: "Economy under six hours.",
        passage: `${documentID}#0`,
        source: `knowledge/${baseID}/${documentID}`,
      },
    ])
    const next = await call(tools, "knowledge_read", { documentID, offset: 20, limit: 100 }, context)
    expect(next.output).toContain("urs.")
    expect(next.output).toContain("Domestic cap is 3000000 VND.")
    expect(next.output).toContain("End of document.")
    expect(next.citations?.map((citation) => citation.chunkIndex)).toEqual([0, 1])
    expect(calls).toEqual([])

    const outside = await call(tools, "knowledge_read", { documentID }, { knowledgeBases: [otherBaseID] })
    expect(outside.isError).toBe(true)
    expect(outside.output).toContain("No readable knowledge document")
    expect((await call(tools, "knowledge_read", { documentID }, { knowledgeBases: [] })).isError).toBe(true)
  })
})
