import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Id } from "../src/id"
import { Knowledge } from "../src/knowledge"
import { Toolbox } from "../src/toolbox"

describe("Knowledge contracts", () => {
  test("makes knowledge base and document IDs and lists their tools", () => {
    expect(Id.prefixes.knowledgeBase).toBe("knb")
    expect(Id.prefixes.knowledgeDocument).toBe("knd")
    expect(Id.KnowledgeBase.safeParse(Id.create("knowledgeBase")).success).toBe(true)
    expect(Id.KnowledgeDocument.safeParse(Id.create("knowledgeDocument")).success).toBe(true)
    expect(Id.KnowledgeBase.safeParse(Id.create("knowledgeDocument")).success).toBe(false)
    expect(Toolbox.NATIVE_TOOLS).toEqual(expect.arrayContaining(Knowledge.TOOLS))
  })

  test("applies input defaults and rejects bad names or visibility", () => {
    expect(Knowledge.Input.parse({ name: "travel" })).toEqual({
      name: "travel",
      description: "",
      visibility: "private",
    })
    expect(Knowledge.Input.parse({ name: "travel", visibility: "org" }).visibility).toBe("org")
    expect(Knowledge.Input.safeParse({ name: "Travel Team" }).success).toBe(false)
    expect(Knowledge.Input.safeParse({ name: "travel", visibility: "public" }).success).toBe(false)
  })

  test("validates documents, search queries and hits", () => {
    const baseID = Id.create("knowledgeBase")
    const documentID = Id.create("knowledgeDocument")
    expect(
      Knowledge.Document.parse({
        id: documentID,
        knowledgeBaseID: baseID,
        name: "policy.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        chars: 20,
        chunks: 1,
        uploadedAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toMatchObject({ chunks: 1 })
    expect(Knowledge.SearchQuery.parse({ q: "travel", limit: "5" })).toMatchObject({ q: "travel", limit: 5 })
    expect(Knowledge.SearchQuery.parse({ q: "travel", mode: "keyword" }).mode).toBe("keyword")
    expect(Knowledge.SearchQuery.safeParse({ q: "" }).success).toBe(false)
    expect(Knowledge.SearchQuery.safeParse({ q: "travel", mode: "vector" }).success).toBe(false)
    expect(Knowledge.ReindexResult.parse({ model: "text-embedding-3-small", documents: 2, chunks: 5 })).toEqual({
      model: "text-embedding-3-small",
      documents: 2,
      chunks: 5,
    })
    expect(
      Knowledge.Hit.parse({
        knowledgeBaseID: baseID,
        knowledgeBaseName: "travel",
        documentID,
        documentName: "policy.pdf",
        chunkIndex: 0,
        score: 1000,
        text: "Economy under six hours.",
      }),
    ).toMatchObject({ chunkIndex: 0 })
    expect(
      Knowledge.Citation.parse({
        knowledgeBaseID: baseID,
        knowledgeBaseName: "travel",
        documentID,
        documentName: "policy.pdf",
        chunkIndex: 0,
        text: "Economy under six hours.",
      }),
    ).toMatchObject({ documentID, chunkIndex: 0 })
    expect(Knowledge.PromoteInput.parse({ artifactID: "art_1" })).toEqual({ artifactID: "art_1" })
    expect(Knowledge.PromoteInput.parse({ artifactID: " art_1 ", name: " report.md " })).toEqual({
      artifactID: "art_1",
      name: "report.md",
    })
    expect(Knowledge.PromoteInput.safeParse({ artifactID: "" }).success).toBe(false)
    expect(Knowledge.PromoteInput.safeParse({ artifactID: "art_1", name: "../secret" }).success).toBe(false)
  })

  test("adds agent knowledge references and routes, with search declared before get", () => {
    const baseID = Id.create("knowledgeBase")
    const parsed = AgentSpec.Info.parse({
      id: Id.agent(),
      name: "researcher",
      knowledgeBases: [baseID],
    })
    expect(parsed.knowledgeBases).toEqual([baseID])
    expect(AgentSpec.Info.safeParse({ id: Id.agent(), name: "researcher", knowledgeBases: ["travel"] }).success).toBe(
      false,
    )
    const keys = Object.keys(Api.routes.knowledge)
    expect(keys.indexOf("search")).toBeLessThan(keys.indexOf("get"))
    expect(Api.routes.knowledge.search.path).toBe("/api/knowledge/search")
    expect(Api.routes.knowledge.reindex).toMatchObject({
      method: "POST",
      path: "/api/knowledge/:knowledgeBaseID/reindex",
      response: Knowledge.ReindexResult,
    })
    expect(Api.routes.knowledge.upload.method).toBe("POST")
    expect(Api.routes.knowledge.promote.path).toBe("/api/knowledge/:knowledgeBaseID/documents/from-artifact")
    expect(Api.routes.knowledge.removeDocument.path).toBe("/api/knowledge/:knowledgeBaseID/documents/:documentID")
  })
})

test("citations stored without a revision or passage reference still parse", () => {
  const legacy = {
    knowledgeBaseID: Id.create("knowledgeBase"),
    knowledgeBaseName: "policy",
    documentID: Id.create("knowledgeDocument"),
    documentName: "policy.txt",
    chunkIndex: 0,
    text: "Economy under six hours.",
  }
  expect(Knowledge.Citation.parse(legacy)).toEqual(legacy)
})
