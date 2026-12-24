import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import type { Memory } from "@xone/contracts/memory"

import type { Notes } from "../../src/notes"

/** A temporary workspace folder with a small expenses file. Use with `await using`. */
export async function tmpWorkspace() {
  const workspaceDir = await mkdtemp(path.join(tmpdir(), "xone-tools-"))
  await Bun.write(path.join(workspaceDir, "expenses.csv"), "date,item\n2026-10-03,Hotel\n")
  return { workspaceDir, [Symbol.asyncDispose]: () => rm(workspaceDir, { recursive: true, force: true }) }
}

/** A small real memory port for tool tests; namespace isolation is the store's job. */
export function memoryStore() {
  const records = new Map<string, Memory.Info>()
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()
  const store: Notes.Store = {
    async save(namespace, text, options = {}) {
      const duplicate = [...records.values()].find(
        (record) =>
          record.namespace === namespace && record.status !== "invalid" && normalize(record.text) === normalize(text),
      )
      if (duplicate) return duplicate
      const now = new Date().toISOString()
      const record: Memory.Info = {
        shareable: false,
        id: Id.create("memory"),
        namespace,
        text,
        kind: options.kind ?? "fact",
        status: options.status ?? "active",
        source: options.source ?? { by: "agent" },
        revision: 1,
        pinned: false,
        ...(options.topic === undefined ? {} : { topic: options.topic }),
        ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
        createdAt: now,
        updatedAt: now,
      }
      records.set(record.id, record)
      return record
    },
    async update(namespace, id, input) {
      const record = records.get(id)
      if (!record || record.namespace !== namespace) return undefined
      const next: Memory.Info = {
        ...record,
        ...(input.text === undefined ? {} : { text: input.text }),
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.source === undefined ? {} : { source: input.source }),
        ...(input.topic === undefined ? {} : input.topic === null ? { topic: undefined } : { topic: input.topic }),
        ...(input.expiresAt === undefined
          ? {}
          : input.expiresAt === null
            ? { expiresAt: undefined }
            : { expiresAt: input.expiresAt }),
        ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
        revision: record.revision + 1,
        updatedAt: new Date().toISOString(),
      }
      if (next.topic === undefined) delete next.topic
      if (next.expiresAt === undefined) delete next.expiresAt
      records.set(id, next)
      return next
    },
    async list(namespace, options = {}) {
      const query = options.query?.trim().toLowerCase()
      const status = options.status
      const found = [...records.values()]
        .filter((record) => record.namespace === namespace)
        .filter((record) => (status === "all" ? true : status ? record.status === status : record.status !== "invalid"))
        .filter((record) => !query || record.text.toLowerCase().includes(query))
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
      return options.limit === undefined ? found : found.slice(0, options.limit)
    },
    async remove(namespace, id) {
      const record = records.get(id)
      if (!record || record.namespace !== namespace) return false
      return records.delete(id)
    },
  }
  return { store, entries: () => [...records.values()] }
}

/** Runs one tool call through the real registry: parse, then execute. */
export async function call(tools: Tool.Info[], name: string, args: object, context: Partial<Tool.Context> = {}) {
  const registry = Tool.registry(tools)
  const prepared = registry.prepare(name, JSON.stringify(args))
  if ("error" in prepared) return Tool.failure(prepared.error)
  return registry.execute(prepared, { runID: "run_1", callID: "c1", step: 1, ...context })
}
