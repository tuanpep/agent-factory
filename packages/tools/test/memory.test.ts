import { describe, expect, test } from "bun:test"
import path from "node:path"

import { Memory } from "../src/memory"
import { call, tmpWorkspace } from "./lib/project"

describe.each([
  ["memory", async () => ({ store: Memory.memory(), reopen: undefined, project: undefined })],
  [
    "file",
    async () => {
      const project = await tmpWorkspace()
      const file = path.join(project.workspaceDir, "memory.jsonl")
      return { store: Memory.file(file), reopen: () => Memory.file(file), project }
    },
  ],
])("store: %s", (_name, make) => {
  test("add assigns ascending ids and list is newest first", async () => {
    const { store, project } = await make()
    await using _ = project
    expect(store.add({ text: "first" }).id).toBe(1)
    expect(store.add({ text: "second", tags: ["x"] })).toMatchObject({ id: 2, tags: ["x"] })
    expect(store.list().map((entry) => entry.text)).toEqual(["second", "first"])
    expect(store.list(1).map((entry) => entry.text)).toEqual(["second"])
  })

  test("search ranks by matched terms, then recency, and ignores case", async () => {
    const { store, project } = await make()
    await using _ = project
    store.add({ text: "The user likes Tea" })
    store.add({ text: "Budget for Tokyo trip is 2000 USD" })
    store.add({ text: "Tokyo hotel preference: quiet", tags: ["travel"] })
    store.add({ text: "The user's tea is green" })
    expect(store.search("tokyo budget").map((entry) => entry.id)).toEqual([2, 3])
    expect(store.search("TEA").map((entry) => entry.id)).toEqual([4, 1])
    expect(store.search("travel").map((entry) => entry.id)).toEqual([3])
    expect(store.search("nothing here")).toEqual([])
    expect(store.search("tea", 1).map((entry) => entry.id)).toEqual([4])
  })

  test("remove deletes once and ids are not reused", async () => {
    const { store, project } = await make()
    await using _ = project
    store.add({ text: "a" })
    store.add({ text: "b" })
    expect(store.remove(2)).toBe(true)
    expect(store.remove(2)).toBe(false)
    expect(store.add({ text: "c" }).id).toBe(2)
  })

  test("a reopened file keeps entries", async () => {
    const { store, reopen, project } = await make()
    await using _ = project
    if (!reopen) return
    store.add({ text: "kept", tags: ["t"] })
    store.add({ text: "dropped" })
    store.remove(2)
    expect(reopen().list()).toEqual([expect.objectContaining({ id: 1, text: "kept", tags: ["t"] })])
  })
})

describe("memory tools", () => {
  test("remember then recall", async () => {
    const store = Memory.memory()
    const tools = Memory.tools(store)
    const saved = await call(tools, "remember", { text: "  Prefers   window seats ", tags: ["travel"] })
    expect(saved).toEqual({ output: "Remembered #1.", isError: false })
    await call(tools, "remember", { text: "Budget is 500 USD", tags: null })
    const found = await call(tools, "recall", { query: "window", limit: null })
    expect(found.output).toContain("[travel]: Prefers window seats")
    expect((await call(tools, "recall", { query: "zebra", limit: 3 })).output).toBe("No matching memories.")
  })

  test("recall is read-only, remember declares a resource, arguments are validated", async () => {
    const tools = Memory.tools(Memory.memory())
    const remember = tools.find((tool) => tool.name === "remember")!
    expect(remember.readOnly).toBeFalsy()
    expect(remember.resources?.({ text: "x", tags: null })).toEqual(["memory"])
    expect(tools.find((tool) => tool.name === "recall")?.readOnly).toBe(true)
    expect((await call(tools, "remember", { text: "", tags: null })).isError).toBe(true)
  })
})
