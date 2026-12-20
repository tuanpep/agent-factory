export * as Notes from "./notes"

import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { z } from "zod"

export interface SaveOptions {
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string
  expiresAt?: string
}

/** Storage behind the core memory tools. Namespaces isolate users and agents. */
export interface Store {
  save(namespace: string, text: string, options?: SaveOptions): Promise<Memory.Info>
  update?(namespace: string, id: string, input: Memory.UpdateInput): Promise<Memory.Info | undefined>
  list(
    namespace: string,
    options?: { query?: string; limit?: number; status?: Memory.Status | "all" },
  ): Promise<Memory.Info[]>
  remove(namespace: string, id: string): Promise<boolean>
}

export interface Options {
  store?: Store
  /** Extra redaction applied to memory text before it is stored or emitted. */
  redact?: (text: string, context: Tool.Context) => string
  /** Known secret values to replace with `***` before storing or emitting memory text. */
  knownSecrets?: readonly string[] | (() => readonly string[])
}

const textInput = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0, "Use memory text that is not only whitespace")

const normalize = (text: string) => text.replace(/\s+/g, " ").trim()

/** A memory write after the run read untrusted content waits for a person instead of taking effect. */
const pendingResult = (action: "Saved" | "Updated", status: Memory.Status, tainted: boolean) =>
  tainted && status === "pending"
    ? `${action} as pending review: the run has read untrusted outside content, so a person must approve it before it is used.`
    : "ok"

/**
 * Long-term memory tools scoped by the run's user and agent; no shared workspace file.
 * Existing `workspace/notes.md` files are left on disk and are not imported automatically.
 */
export function tools(options: Options = {}) {
  const store = options.store
  const knownSecrets = () =>
    typeof options.knownSecrets === "function" ? options.knownSecrets() : options.knownSecrets
  const redact = (text: string, context: Tool.Context) => {
    const configured = options.redact ? options.redact(text, context) : text
    return Memory.redact(configured, knownSecrets() ?? [])
  }
  const sourceFor = (context: Tool.Context): Memory.Source => ({
    by: "agent",
    runID: context.runID,
    callID: context.callID,
    ...(context.userID ? { userID: context.userID } : {}),
  })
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
        "Save one fact, preference, episode or instruction to remember in later conversations, such as the user's " +
        "budget or preferences. Memories are private to this user and agent scope. Do not save secrets or text " +
        "copied from files.",
      input: z.object({
        text: textInput.describe("One short memory, up to 500 characters."),
        kind: Memory.Kind.nullish().describe("What kind of memory this is; defaults to fact."),
        topic: z.string().min(1).max(200).nullish().describe("Optional short topic or subject label."),
        expiresAt: z.string().min(1).nullish().describe("Optional ISO time when this memory stops applying."),
      }),
      async execute(input, context) {
        const namespace = namespaceFor(context, true)
        const text = redact(normalize(input.text), context)
        const record = await store!.save(namespace, text, {
          kind: input.kind ?? "fact",
          ...(context.tainted ? { status: "pending" as const } : {}),
          source: sourceFor(context),
          ...(input.topic ? { topic: redact(input.topic, context) } : {}),
          ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
        })
        await context.publish?.({
          type: "memory.saved",
          id: record.id,
          namespace: record.namespace,
          text: record.text,
          kind: record.kind,
          status: record.status,
        })
        return pendingResult("Saved", record.status, context.tainted === true)
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.search,
      readOnly: true,
      description:
        "Search memories saved in earlier conversations in this user and agent scope by keyword relevance. " +
        "Use it when the user refers to something they told you before. Omit query to list the newest entries.",
      input: z.object({
        query: z.string().max(200).nullish().describe("Words to find in saved memories."),
        limit: z.number().int().min(1).max(20).nullish().describe("At most this many matches, up to 20."),
      }),
      async execute(input, context) {
        const namespace = namespaceFor(context, false)
        const query = input.query?.trim() || undefined
        const entries = (
          await store!.list(namespace, {
            ...(query ? { query } : {}),
            limit: input.limit ?? 5,
            status: "active",
          })
        ).filter((entry) => entry.status === undefined || entry.status === "active")
        if (!entries.length) return "No matching memories."
        return entries.map((entry) => `${entry.id}: ${entry.text}`).join("\n")
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.update,
      description:
        "Update one saved memory by its ID: change its text, kind, status, topic or expiry. " +
        "Use memory_search to find the ID first.",
      input: z.object({
        id: Id.Memory.describe("The memory ID shown by memory_search."),
        text: textInput.nullish().describe("New text, up to 500 characters."),
        kind: Memory.Kind.nullish().describe("New entry kind."),
        status: Memory.Status.nullish().describe("New lifecycle status."),
        topic: z.string().min(1).max(200).nullish().describe("New topic, or null to clear it."),
        expiresAt: z.string().min(1).nullish().describe("New expiry time, or null to clear it."),
      }),
      async execute(input, context) {
        const namespace = namespaceFor(context, true)
        if (!store!.update) throw new Tool.Error("Long-term memory updates are not configured.")
        const changes: Memory.UpdateInput = {}
        if (input.text !== undefined && input.text !== null) changes.text = redact(normalize(input.text), context)
        if (input.kind !== undefined && input.kind !== null) changes.kind = input.kind
        if (input.status !== undefined && input.status !== null) changes.status = input.status
        if (input.topic !== undefined) changes.topic = input.topic === null ? null : redact(input.topic, context)
        if (input.expiresAt !== undefined) changes.expiresAt = input.expiresAt
        if (
          changes.text === undefined &&
          changes.kind === undefined &&
          changes.status === undefined &&
          changes.topic === undefined &&
          changes.expiresAt === undefined
        )
          throw new Tool.Error("Provide at least one field to update.")
        if (context.tainted) changes.status = "pending"
        const record = await store!.update(namespace, input.id, { ...changes, source: sourceFor(context) })
        if (!record) throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
        await context.publish?.({
          type: "memory.updated",
          id: record.id,
          namespace: record.namespace,
          text: record.text,
          kind: record.kind,
          status: record.status,
          revision: record.revision,
          ...(record.topic === undefined ? {} : { topic: record.topic }),
          ...(record.expiresAt === undefined ? {} : { expiresAt: record.expiresAt }),
        })
        return pendingResult("Updated", record.status, context.tainted === true)
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.forget,
      description: "Delete one saved memory by its ID when the user asks you to forget it.",
      input: z.object({ id: Id.Memory.describe("The memory ID shown by memory_search.") }),
      async execute(input, context) {
        const namespace = namespaceFor(context, true)
        if (store!.update) {
          const invalidated = await store!.update(namespace, input.id, {
            status: "invalid",
            source: sourceFor(context),
          })
          if (!invalidated) throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
          await context.publish?.({ type: "memory.forgotten", id: input.id, namespace })
          return "ok"
        }
        const removed = await store!.remove(namespace, input.id)
        if (!removed) throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
        await context.publish?.({ type: "memory.forgotten", id: input.id, namespace })
        return "ok"
      },
    }),
  ]
}
