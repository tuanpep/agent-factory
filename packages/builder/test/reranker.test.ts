import { describe, expect, test } from "bun:test"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Store } from "@xone/agent/store"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { RetrievalEval } from "../src/retrieval-eval"
import { adminActor } from "./lib/native"

type Request = { query: string; documents: string[]; authorization: string | null }

/** A rerank endpoint on port 0 that prefers passages mentioning "wanted". */
function endpoint(respond?: () => Response | Promise<Response>) {
  const requests: Request[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = (await request.json()) as { query: string; documents: string[] }
      requests.push({ ...body, authorization: request.headers.get("authorization") })
      if (respond) return respond()
      return Response.json({
        results: body.documents.map((text, index) => ({ index, relevance_score: text.includes("wanted") ? 1 : 0 })),
      })
    },
  })
  return {
    requests,
    url: `http://127.0.0.1:${server.port}/rerank`,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

async function searching(reranker?: Record<string, unknown>, approved = ["127.0.0.1"]) {
  const builder = await Builder.create(await Config.load({ directory: import.meta.dir }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    native: { workspaceDir: import.meta.dir },
    runs: Store.memory(),
    files: FileStore.memory(),
    resolveSecret: (name) => (name === "RERANK_KEY" ? "rerank-token-value" : undefined),
  })
  const saved = await builder.knowledge.create({ name: "Docs", description: "", visibility: "private" }, adminActor)
  if (!("base" in saved)) throw new Error("base was refused")
  // Keyword ranking puts the passage that repeats the word first.
  for (const [name, text] of [
    ["first.txt", "refund refund refund policy"],
    ["second.txt", "the wanted refund answer is in this much longer passage about other matters"],
  ] as const)
    await builder.knowledge.upload(
      saved.base.id,
      { name, contentType: "text/plain", bytes: new TextEncoder().encode(text) },
      adminActor,
    )
  const settings = builder.settings.get()
  await builder.settings.update({
    ...settings,
    egress: { approvedInternalHosts: approved },
    knowledge: { ...settings.knowledge, ...(reranker ? { reranker: reranker as never } : {}) },
  })
  const names = async (limit = 5, mode?: "keyword") =>
    (await builder.knowledge.search({ q: "refund", limit, mode }, adminActor)).map((hit) => hit.documentName)
  return { names, builder }
}

describe("knowledge reranker", () => {
  test("is off by default", () => {
    expect(Settings.Info.parse({}).knowledge.reranker).toBeUndefined()
  })

  test("reorders hits beyond the limit and sends the secret as a bearer token", async () => {
    await using server = endpoint()
    const { names } = await searching({ url: server.url, apiKeyRef: "RERANK_KEY" })
    expect(await names(1)).toEqual(["second.txt"])
    expect(server.requests[0]!.documents).toHaveLength(2)
    expect(server.requests[0]!.authorization).toBe("Bearer rerank-token-value")
    // Keyword mode is the store's own ranking.
    expect(await names(1, "keyword")).toEqual(["first.txt"])
    expect(server.requests).toHaveLength(1)
  })

  test.each([
    ["an error status", () => new Response("no", { status: 500 })],
    ["a malformed reply", () => Response.json({ results: [{ index: 0, relevance_score: 1 }] })],
    ["a redirect", () => Response.redirect("http://127.0.0.1:1/elsewhere", 307)],
    ["a slow reply", () => Bun.sleep(1000).then(() => new Response("late"))],
  ])("keeps the search order after %s", async (_, respond) => {
    await using server = endpoint(respond)
    const { names } = await searching({ url: server.url, timeoutMs: 200 })
    const started = performance.now()
    expect(await names()).toEqual(["first.txt", "second.txt"])
    expect(performance.now() - started).toBeLessThan(900)
    expect(server.requests).toHaveLength(1)
  })

  test("sends nothing to an internal host without approval, or without its secret", async () => {
    await using server = endpoint()
    const unapproved = await searching({ url: server.url }, [])
    expect(await unapproved.names()).toEqual(["first.txt", "second.txt"])
    const missing = await searching({ url: server.url, apiKeyRef: "MISSING_KEY" })
    expect(await missing.names()).toEqual(["first.txt", "second.txt"])
    expect(server.requests).toHaveLength(0)
  })

  test("the retrieval set reports latency and fallbacks of a reranker", async () => {
    const set = await RetrievalEval.load(path.join(import.meta.dir, "retrieval/v1"))
    const plain = await RetrievalEval.run(set)
    const failing = await RetrievalEval.run(set, {
      reranker: { port: { rank: () => Promise.reject(new Error("down")) }, candidates: 20, timeoutMs: 1000 },
    })
    expect(failing.overall).toEqual(plain.overall)
    expect(failing.reranker!.fallbacks).toBeGreaterThan(0)
  })
})
