export * as Notes from "./notes"

import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { z } from "zod"

/** Storage behind the core memory tools. Namespaces isolate users and agents. */
export interface Store {
  save(namespace: string, text: string): Promise<Memory.Info>
  list(namespace: string, options?: { query?: string; limit?: number }): Promise<Memory.Info[]>
  remove(namespace: string, id: string): Promise<boolean>
}

export interface Options {
  store?: Store
}

/**
 * Long-term memory tools scoped by the run's user and agent; no shared workspace file.
 * Existing `workspace/notes.md` files are left on disk and are not imported automatically.
 */
export function tools(options: Options = {}) {
  const store = options.store
  const namespaceFor = (context: Tool.Context, write: boolean) => {
    const settings = context.memory ?? Memory.DEFAULT_SETTINGS
    if (settings.scope === "none") throw new Tool.Error("Long-term memory is turned off for this agent.")
    if (write && settings.readOnly) throw new Tool.Error("Long-term memory is read-only for this agent.")
    const namespace = Memory.namespace(settings, { userID: context.userID, agentID: context.agentID })
    if (!namespace) throw new Tool.Error("Long-term memory is not available for this run.")
    if (!store) throw new Tool.Error("Long-term memory is not configured.")
    return namespace
  }
  return [
    Tool.define({
      name: Memory.TOOL_NAMES.save,
      description:
        "Save one fact to remember in later conversations, such as the user's budget or preferences. " +
        "Memories are private to this user and agent scope. Do not save secrets or text copied from files.",
      input: z.object({
        text: z
          .string()
          .min(1)
          .max(500)
          .refine((value) => value.trim().length > 0, "Use memory text that is not only whitespace")
          .describe("One short fact, up to 500 characters."),
      }),
      async execute(input, context) {
        const namespace = namespaceFor(context, true)
        const text = input.text.replace(/\s+/g, " ").trim()
        const record = await store!.save(namespace, text)
        await context.publish?.({
          type: "memory.saved",
          id: record.id,
          namespace: record.namespace,
          text: record.text,
        })
        return "ok"
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.search,
      readOnly: true,
      description:
        "Search memories saved in earlier conversations in this user and agent scope. " +
        "Use it when the user refers to something they told you before. Omit query to list the newest entries.",
      input: z.object({
        query: z.string().max(200).nullish().describe("Words to find in saved memories."),
        limit: z.number().int().min(1).max(20).nullish().describe("At most this many matches, up to 20."),
      }),
      async execute(input, context) {
        const namespace = namespaceFor(context, false)
        const query = input.query?.trim() || undefined
        const entries = await store!.list(namespace, {
          ...(query ? { query } : {}),
          limit: input.limit ?? 5,
        })
        if (!entries.length) return "No matching memories."
        return entries.map((entry) => `${entry.id}: ${entry.text}`).join("\n")
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.forget,
      description: "Delete one saved memory by its ID when the user asks you to forget it.",
      input: z.object({ id: Id.Memory.describe("The memory ID shown by memory_search.") }),
      async execute(input, context) {
        const namespace = namespaceFor(context, true)
        const removed = await store!.remove(namespace, input.id)
        if (!removed) throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
        await context.publish?.({ type: "memory.forgotten", id: input.id, namespace })
        return "ok"
      },
    }),
  ]
}
