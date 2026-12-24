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
  /** When the writing run started: deletions, corrections and opt-outs since then refuse the write. */
  asOf?: string
  /** The personal namespace the content came from, when writing elsewhere. */
  subject?: string
}

/** Storage behind the core memory tools. Namespaces isolate users and agents. */
export interface Store {
  save(namespace: string, text: string, options?: SaveOptions): Promise<Memory.Info>
  update?(
    namespace: string,
    id: string,
    input: Memory.UpdateInput & Pick<SaveOptions, "asOf" | "subject">,
  ): Promise<Memory.Info | undefined>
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
  /** Per-user opt-out: when true, every memory tool refuses to run for that user. */
  isOptedOut?: (userID: string) => Promise<boolean> | boolean
  /** When the conversation turn behind a run began, so a run cannot save again what was removed while it ran. */
  startedAt?: (runID: string) => Promise<string | undefined>
}

const textInput = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0, "Use memory text that is not only whitespace")

const normalize = (text: string) => text.replace(/\s+/g, " ").trim()

/** A memory write after untrusted output or to shared memory waits for review instead of taking effect. */
const pendingResult = (action: "Saved" | "Updated", status: Memory.Status, tainted: boolean, shared = false) =>
  status === "pending" && shared
    ? `${action} as pending review: a maintainer must approve it before shared memory uses it.`
    : tainted && status === "pending"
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
  const settingsFor = (context: Tool.Context) => context.memory ?? Memory.DEFAULT_SETTINGS
  const accessFor = (context: Tool.Context) => settingsFor(context).shared?.access ?? "none"
  const sharedNamespaceFor = (context: Tool.Context) => {
    const access = accessFor(context)
    return access !== "none" && context.agentID ? Memory.sharedNamespace(context.agentID) : undefined
  }
  const requireStore = () => {
    if (!store) throw new Tool.Error("Long-term memory is not configured.")
    return store
  }
  /** The commit checks for a write by this run: what was current when it started, and whose content it is. */
  const limitsFor = async (context: Tool.Context) => {
    const asOf = await options.startedAt?.(context.runID)
    const subject = context.userID
      ? Memory.namespace(settingsFor(context), { userID: context.userID, agentID: context.agentID })
      : undefined
    return { ...(asOf === undefined ? {} : { asOf }), ...(subject === undefined ? {} : { subject }) }
  }
  const requireEnabled = async (context: Tool.Context) => {
    if (context.userID && options.isOptedOut && (await options.isOptedOut(context.userID)))
      throw new Tool.Error("Long-term memory is turned off for this user.")
  }
  const personalNamespaceFor = (context: Tool.Context, write: boolean) => {
    const settings = settingsFor(context)
    const access = accessFor(context)
    const sharedNamespace = sharedNamespaceFor(context)
    if (settings.scope === "none" && access === "none")
      throw new Tool.Error("Long-term memory is turned off for this agent.")
    if (write && settings.readOnly) throw new Tool.Error("Long-term memory is read-only for this agent.")
    const namespace = Memory.namespace(settings, { userID: context.userID, agentID: context.agentID })
    if (namespace && namespace === sharedNamespace && write && access === "read")
      throw new Tool.Error("Shared memory is read-only for this agent.")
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
        await requireEnabled(context)
        const settings = settingsFor(context)
        const sharedNamespace = sharedNamespaceFor(context)
        const text = redact(normalize(input.text), context)
        if (accessFor(context) === "read_write" && sharedNamespace) {
          if (settings.readOnly) throw new Tool.Error("Long-term memory is read-only for this agent.")
          const record = await requireStore().save(sharedNamespace, text, {
            kind: input.kind ?? "fact",
            status: "pending",
            source: sourceFor(context),
            ...(await limitsFor(context)),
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
          return pendingResult("Saved", record.status, context.tainted === true, true)
        }
        const namespace = personalNamespaceFor(context, true)
        if (!namespace) throw new Tool.Error("Long-term memory is not available for this run.")
        const record = await requireStore().save(namespace, text, {
          kind: input.kind ?? "fact",
          ...(context.tainted ? { status: "pending" as const } : {}),
          source: sourceFor(context),
          ...(await limitsFor(context)),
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
        await requireEnabled(context)
        const memory = requireStore()
        const query = input.query?.trim() || undefined
        const sharedNamespace = sharedNamespaceFor(context)
        const personalNamespace = personalNamespaceFor(context, false)
        if (!sharedNamespace && !personalNamespace)
          throw new Tool.Error("Long-term memory is not available for this run.")
        const limit = input.limit ?? 5
        const lines: string[] = []
        if (sharedNamespace) {
          const sharedEntries = (
            await memory.list(sharedNamespace, {
              ...(query ? { query } : {}),
              limit,
              status: "active",
            })
          ).filter((entry) => (entry.status ?? "active") === "active" && !Memory.expired(entry))
          lines.push(...sharedEntries.map((entry) => `[shared] ${entry.id}: ${Memory.promptText(entry)}`))
        }
        const remaining = Math.max(0, limit - lines.length)
        if (personalNamespace && personalNamespace !== sharedNamespace && remaining > 0) {
          const personalEntries = (
            await memory.list(personalNamespace, {
              ...(query ? { query } : {}),
              limit: remaining,
              status: "active",
            })
          ).filter((entry) => (entry.status ?? "active") === "active" && !Memory.expired(entry))
          lines.push(...personalEntries.map((entry) => `${entry.id}: ${Memory.promptText(entry)}`))
        }
        if (!lines.length) return "No matching memories."
        return lines.join("\n")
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
        await requireEnabled(context)
        const memory = requireStore()
        if (!memory.update) throw new Tool.Error("Long-term memory updates are not configured.")
        const personalNamespace = personalNamespaceFor(context, true)
        const sharedNamespace = sharedNamespaceFor(context)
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
        const publish = async (record: Memory.Info, shared: boolean) => {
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
          return pendingResult("Updated", record.status, context.tainted === true, shared)
        }
        // Deleting is always allowed; writing content is checked against what changed since the run started.
        const limits = changes.status === "invalid" ? {} : await limitsFor(context)
        if (personalNamespace && personalNamespace !== sharedNamespace) {
          const record = await memory.update(personalNamespace, input.id, {
            ...changes,
            ...limits,
            source: sourceFor(context),
          })
          if (record) return publish(record, false)
        }
        if (sharedNamespace) {
          if (accessFor(context) !== "read_write")
            throw new Tool.Error("Shared memories can only be changed by maintainers.")
          const record = await memory.update(sharedNamespace, input.id, {
            ...changes,
            ...limits,
            status: "pending",
            source: sourceFor(context),
          })
          if (record) return publish(record, true)
        }
        throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
      },
    }),
    Tool.define({
      name: Memory.TOOL_NAMES.forget,
      description: "Delete one saved memory by its ID when the user asks you to forget it.",
      input: z.object({ id: Id.Memory.describe("The memory ID shown by memory_search.") }),
      async execute(input, context) {
        await requireEnabled(context)
        const memory = requireStore()
        const personalNamespace = personalNamespaceFor(context, true)
        const sharedNamespace = sharedNamespaceFor(context)
        if (personalNamespace && personalNamespace !== sharedNamespace) {
          if (memory.update) {
            const invalidated = await memory.update(personalNamespace, input.id, {
              status: "invalid",
              source: sourceFor(context),
            })
            if (invalidated) {
              await context.publish?.({ type: "memory.forgotten", id: input.id, namespace: personalNamespace })
              return "ok"
            }
          } else {
            const removed = await memory.remove(personalNamespace, input.id)
            if (removed) {
              await context.publish?.({ type: "memory.forgotten", id: input.id, namespace: personalNamespace })
              return "ok"
            }
          }
        }
        if (sharedNamespace)
          throw new Tool.Error(
            accessFor(context) === "read_write"
              ? "Shared memories can only be purged by maintainers."
              : "Shared memory is read-only for this agent.",
          )
        throw new Tool.Error(`No memory with ID '${input.id}' in this scope.`)
      },
    }),
  ]
}
