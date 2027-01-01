import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { MemoryStore } from "../src/memory-store"
import { PostgresMemoryStore } from "../src/memory-store/postgres"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { publishNative } from "./lib/native"

describe("memory keyword search and budgeted recall", () => {
  const databaseURL = process.env.XONE_TEST_DATABASE_URL
  if (!databaseURL) console.log("Skipping the PostgreSQL memory recall test: XONE_TEST_DATABASE_URL is not set")

  const adapters: [string, boolean, () => Promise<{ store: MemoryStore.Store; dispose: () => Promise<void> }>][] = [
    [
      "memory",
      false,
      async () => {
        const store = MemoryStore.memory()
        return { store, dispose: () => store.close() }
      },
    ],
    [
      "postgres",
      !databaseURL,
      async () => {
        const database = await tmpDatabase()
        const store = await PostgresMemoryStore.open(database.url)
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
    describe.skipIf(skip)(`memory recall: ${name}`, () => {
      test("ranks keyword matches, filters kinds and recalls relevance tiers within a budget", async () => {
        const { store, dispose } = await open()
        try {
          const namespace = "user:usr_a/agent:agt_1"
          await store.save(namespace, "Budget is 1,000 USD", { kind: "fact" })
          await store.save(namespace, "Prefers window seats", { kind: "preference" })
          await store.save(namespace, "Budget and window seats discussed", { kind: "fact" })
          await store.save(namespace, "Always answer briefly", { kind: "instruction" })
          await store.save(namespace, "Likes tea", { kind: "fact" })
          await store.save(namespace, "Flight to Paris booked", { kind: "episode" })
          await store.save(namespace, "Hotel in Rome booked", { kind: "episode" })
          await store.save(namespace, "Older episode", { kind: "episode" })

          expect((await store.list(namespace, { query: "window" })).map((record) => record.text)).toEqual([
            "Budget and window seats discussed",
            "Prefers window seats",
          ])
          expect((await store.list(namespace, { query: "budget", kind: "preference" })).length).toBe(0)

          const recalled = await MemoryStore.recall(store, namespace, {
            task: "What is my budget?",
            budgetChars: 200,
          })
          const texts = recalled.map((record) => record.text)
          expect(
            texts.slice(0, 2).every((text) => text === "Prefers window seats" || text === "Always answer briefly"),
          ).toBe(true)
          expect(texts).toContain("Budget and window seats discussed")
          expect(texts).toContain("Budget is 1,000 USD")
          expect(texts).not.toContain("Likes tea")
          const episodeIndexes = texts.flatMap((text, index) =>
            text.includes("booked") || text === "Older episode" ? [index] : [],
          )
          expect(episodeIndexes.length).toBeGreaterThanOrEqual(1)
          expect(episodeIndexes.length).toBeLessThanOrEqual(2)
          expect(Math.min(...episodeIndexes)).toBeGreaterThan(texts.indexOf("Budget is 1,000 USD"))
          expect(recalled.reduce((chars, record) => chars + record.text.length, 0)).toBeLessThanOrEqual(200)

          const recent = await MemoryStore.recall(store, namespace, {
            task: "What is my budget?",
            mode: "recent",
            budgetChars: 200,
          })
          expect(recent[0]?.text).toBe("Older episode")
        } finally {
          await dispose()
        }
      })
    })
  }

  test("AgentSpec.memory.recall parses budget and mode and the engine injects relevant entries within budget", async () => {
    const spec = AgentSpec.Info.parse({
      id: "agt_00000000-0000-7000-8000-000000000001",
      name: "assistant",
      category: "common",
      memory: { scope: "user_agent", recall: { budgetChars: 100, mode: "recent" } },
    })
    expect(spec.memory.recall).toEqual({ budgetChars: 100, mode: "recent" })

    const directory = await mkdtemp(path.join(tmpdir(), "xone-memory-recall-"))
    try {
      const config = await Config.load({ directory })
      const scripted = ScriptedModel.create([{ text: "ok" }])
      const memoryStore = MemoryStore.memory()
      const builder = await Builder.create(config, {
        newInstallMode: "observe",
        agents: AgentStore.memory(),
        registry: RegistryStore.memory(),
        files: FileStore.memory(),
        runs: Store.memory(),
        toolboxes: ToolboxStore.memory(),
        memoryStore,
        native: { workspaceDir: path.join(directory, "workspace") },
        model: scripted.model,
      })
      try {
        const toolbox = await publishNative(builder, { name: "memory", tools: ["memory_save", "memory_search"] })
        const created = await builder.agents.create(
          AgentSpec.Input.parse({
            name: "assistant",
            tools: [{ toolbox: toolbox.id, version: toolbox.version }],
            memory: { recall: { budgetChars: 40, mode: "relevant" } },
          }),
        )
        if (!("spec" in created)) throw new Error(JSON.stringify(created))
        const namespace = `user:usr_alice/agent:${created.spec.id}`
        await memoryStore.save(namespace, "Prefers aisle seats", { kind: "preference" })
        await memoryStore.save(namespace, "Budget is 1,000 USD", { kind: "fact" })
        await memoryStore.save(namespace, "Unrelated long fact ".repeat(10), { kind: "fact" })
        await builder.engine.run({ task: "What is my budget?", userID: "usr_alice" })
        const prompt = scripted.requests[0]?.messages[0]?.content ?? ""
        expect(prompt).toContain("Prefers aisle seats")
        expect(prompt).toContain("Budget is 1,000 USD")
        expect(prompt).not.toContain("Unrelated long fact")
      } finally {
        await builder.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
