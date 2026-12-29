export * as Memory from "./memory"

import { z } from "zod"

import { Id } from "./id"

/** How long-term memories are scoped for one agent run. */
export const Scope = z.enum(["user", "user_agent", "none"])
export type Scope = z.infer<typeof Scope>

/** What a run may do with the agent-wide shared memory at `agent:<id>`. */
export const SharedAccess = z.enum(["none", "read", "read_write"])
export type SharedAccess = z.infer<typeof SharedAccess>

/** Shared agent memory access. `read_write` lets the model propose entries for maintainer review. */
export const Shared = z.object({
  access: SharedAccess.default("none"),
})
export type Shared = z.infer<typeof Shared>

/** How memory recall selects entries for a run: relevant to its task or simply the newest entries. */
export const RecallMode = z.enum(["relevant", "recent"])
export type RecallMode = z.infer<typeof RecallMode>

/** Prompt injection limits for memories. `budgetChars` caps the total characters of injected entry text. */
export const Recall = z.object({
  budgetChars: z.number().int().positive().max(100_000).optional(),
  mode: RecallMode.default("relevant"),
})
export type Recall = z.infer<typeof Recall>

/** Characters of memory text injected into a run's prompt when `recall.budgetChars` is unset. */
export const DEFAULT_BUDGET_CHARS = 4000
export const DEFAULT_RECALL: Recall = { mode: "relevant", budgetChars: DEFAULT_BUDGET_CHARS }

/** What kind of long-term entry this is. */
export const Kind = z.enum(["fact", "preference", "episode", "instruction"])
export type Kind = z.infer<typeof Kind>

/** One topic background extraction looks for in a finished run. */
export const Topic = z.object({
  label: z.string().trim().min(1).max(100),
  instructions: z.string().trim().min(1).max(2000),
  kind: Kind.default("fact"),
  examples: z.array(z.string().trim().min(1).max(500)).max(10).optional(),
})
export type Topic = z.infer<typeof Topic>

/**
 * Where repeated instruction corrections land after the procedural threshold.
 * - `personal`: ordinary memory entries of kind instruction in the run's namespace.
 * - `agent`: draft proposals on the agent store for a maintainer to accept; never edits the live prompt or published versions.
 */
export const ProceduralTarget = z.enum(["personal", "agent"])
export type ProceduralTarget = z.infer<typeof ProceduralTarget>

/** Distinct finished runs that must propose the same instruction before it becomes procedural memory. */
export const DEFAULT_PROCEDURAL_THRESHOLD = 2

/** Background extraction from a finished run: enabled only when configured, consolidating by default. */
export const Extraction = z.object({
  enabled: z.boolean().default(false),
  topics: z.array(Topic).max(20).default([]),
  /** When false, candidates are only added (deduped) and existing entries are never updated or invalidated. */
  consolidate: z.boolean().default(true),
  /**
   * Where repeated instruction corrections go. Defaults to personal entries; `agent` opens human-gated draft
   * proposals instead of writing memory or editing the agent prompt (experience-to-procedure poisoning channel).
   */
  procedural: ProceduralTarget.default("personal"),
  /** Distinct runs required before an instruction becomes an entry or draft; defaults to 2. */
  proceduralThreshold: z.number().int().positive().max(20).default(DEFAULT_PROCEDURAL_THRESHOLD),
})
export type Extraction = z.infer<typeof Extraction>

export const DEFAULT_EXTRACTION: Extraction = {
  enabled: false,
  topics: [],
  consolidate: true,
  procedural: "personal",
  proceduralThreshold: DEFAULT_PROCEDURAL_THRESHOLD,
}

/** Lifecycle of a proposed change to an agent's instructions. */
export const InstructionDraftStatus = z.enum(["pending", "accepted", "rejected"])
export type InstructionDraftStatus = z.infer<typeof InstructionDraftStatus>

/**
 * A proposed append to an agent's instructions, opened by extraction when the same correction repeats across runs.
 * Never applied to the live draft or published versions until a maintainer accepts and publishes.
 */
export const InstructionDraft = z.object({
  /** Stable id for this agent + normalized instruction text. */
  id: z.string().min(1).max(128),
  agentID: Id.Agent,
  text: z.string().min(1).max(500),
  /** Finished runs that evidenced this correction, oldest first, unique. */
  evidenceRunIDs: z.array(z.string().min(1)).min(1),
  status: InstructionDraftStatus.default("pending"),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type InstructionDraft = z.infer<typeof InstructionDraft>

/** Per-agent memory settings. `readOnly` keeps existing memories readable but disables save and forget. */
export const Settings = z.object({
  scope: Scope.default("user_agent"),
  readOnly: z.boolean().optional(),
  shared: Shared.default({ access: "none" }),
  /** Recall behavior for prompt injection; omitted uses relevant recall with the default character budget. */
  recall: Recall.optional(),
  /** Background extraction topics and consolidation behavior; omitted disables extraction. */
  extraction: Extraction.optional(),
})
export type Settings = z.infer<typeof Settings>

export const DEFAULT_SETTINGS: Settings = {
  scope: "user_agent",
  shared: { access: "none" },
  extraction: DEFAULT_EXTRACTION,
}

/** Lifecycle of an entry: active entries are used, pending ones await review, invalid ones were forgotten. */
export const Status = z.enum(["active", "pending", "invalid"])
export type Status = z.infer<typeof Status>

/** Who wrote or changed an entry, with the run and user that made the change when known. */
export const Source = z.object({
  by: z.enum(["agent", "extractor", "user", "maintainer"]),
  runID: z.string().min(1).optional(),
  callID: z.string().min(1).optional(),
  userID: z.string().min(1).optional(),
})
export type Source = z.infer<typeof Source>

/** Core memory tool names. They are fixed because permission rules key on them. */
export const TOOL_NAMES = {
  save: "memory_save",
  search: "memory_search",
  forget: "memory_forget",
  update: "memory_update",
} as const

export const TOOLS: readonly string[] = [TOOL_NAMES.save, TOOL_NAMES.search, TOOL_NAMES.forget, TOOL_NAMES.update]

const textInput = z
  .string()
  .min(1)
  .max(500)
  .refine((value) => value.trim().length > 0, "Use memory text that is not only whitespace")

/** Changes accepted by one memory update. Null clears an optional field. */
export const UpdateInput = z.object({
  text: textInput.optional(),
  kind: Kind.optional(),
  status: Status.optional(),
  source: Source.optional(),
  topic: z.string().min(1).max(200).nullable().optional(),
  expiresAt: z.string().min(1).nullable().optional(),
  /** Pinned entries are always injected into a run's prompt, in addition to ordinary recall. */
  pinned: z.boolean().optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

/**
 * One allowlisted preference key. While the platform lists any keys, a saved preference names one of them in its
 * `topic`, and its text is a value of the key's type. `retentionDays` is unset by default: nothing expires.
 */
export const PreferenceKey = z
  .object({
    key: z
      .string()
      .regex(/^[a-z][a-z0-9_.-]{0,63}$/, "Use lowercase letters, digits, '.', '_' or '-', starting with a letter"),
    type: z.enum(["text", "choice", "number", "boolean"]).default("text"),
    choices: z.array(z.string().trim().min(1).max(100)).min(1).max(50).optional(),
    retentionDays: z.number().int().positive().optional(),
  })
  .refine((value) => (value.type === "choice") === (value.choices !== undefined), {
    path: ["choices"],
    message: "Give choices for a choice key, and only for a choice key",
  })
export type PreferenceKey = z.infer<typeof PreferenceKey>

/** Why `text` is not a value of this key, or undefined when it is one. */
export function valueError(key: PreferenceKey, text: string) {
  const value = text.trim()
  if (key.type === "boolean")
    return value === "true" || value === "false" ? undefined : `'${key.key}' takes true or false.`
  if (key.type === "number")
    return value !== "" && Number.isFinite(Number(value)) ? undefined : `'${key.key}' takes a number.`
  if (key.type === "choice")
    return key.choices?.includes(value) ? undefined : `'${key.key}' takes one of: ${key.choices?.join(", ")}.`
  return value === "" ? `'${key.key}' takes text.` : undefined
}

const revision = z.number().int().positive()

/**
 * What the owner of a memory may edit from Chat: text, kind, pin, or whether maintainers may copy it into shared
 * memory. `expectedRevision` is the revision the owner was looking at; a newer one is a conflict.
 */
export const OwnUpdateInput = z
  .object({
    text: textInput.optional(),
    kind: Kind.optional(),
    pinned: z.boolean().optional(),
    shareable: z.boolean().optional(),
    expectedRevision: revision,
  })
  .refine(
    (value) =>
      value.text !== undefined ||
      value.kind !== undefined ||
      value.pinned !== undefined ||
      value.shareable !== undefined,
    { message: "Provide at least one field to update" },
  )
export type OwnUpdateInput = z.infer<typeof OwnUpdateInput>

/** What a maintainer may change on one shared memory: content, lifecycle status or expiry. */
export const SharedUpdateInput = UpdateInput.omit({ source: true }).extend({ expectedRevision: revision.optional() })
export type SharedUpdateInput = z.infer<typeof SharedUpdateInput>

/** Seed shared memory with new text, or promote an existing personal entry by its ID. */
export const SharedCreateInput = z
  .object({
    text: textInput.optional(),
    kind: Kind.optional(),
    status: Status.optional(),
    topic: z.string().min(1).max(200).optional(),
    expiresAt: z.string().min(1).optional(),
    /** A personal entry to copy into shared memory; maintainers only. */
    memoryID: Id.Memory.optional(),
  })
  .superRefine((value, ctx) => {
    const promote = value.memoryID !== undefined
    const seed = value.text !== undefined
    if (promote === seed)
      ctx.addIssue({
        code: "custom",
        path: promote ? ["memoryID"] : ["text"],
        message: promote ? "Provide either text or memoryID, not both" : "Provide text to seed or memoryID to promote",
      })
    if (
      promote &&
      (value.kind !== undefined ||
        value.status !== undefined ||
        value.topic !== undefined ||
        value.expiresAt !== undefined)
    )
      ctx.addIssue({
        code: "custom",
        path: ["memoryID"],
        message: "Promotion keeps the personal entry's kind, status, topic and expiry",
      })
  })
export type SharedCreateInput = z.infer<typeof SharedCreateInput>

/** One stored memory. Namespace is `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>`. */
export const Info = z.object({
  id: Id.Memory,
  namespace: z.string().min(1).max(200),
  text: z.string().min(1).max(500),
  kind: Kind.default("fact"),
  status: Status.default("active"),
  source: Source.default({ by: "agent" }),
  revision: z.number().int().positive().default(1),
  pinned: z.boolean().default(false),
  /** The owner's consent to copy this text into shared memory; a change of text withdraws it. */
  shareable: z.boolean().default(false),
  topic: z.string().min(1).max(200).optional(),
  expiresAt: z.string().min(1).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** Query for the own-memory list; `runID` lists every entry and revision that run produced. */
export const ListQuery = z.object({
  runID: z.string().min(1).max(200).optional(),
  workspaceID: z.string().optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

/** Query for deleting a memory: `purge=true` removes the entry and every revision permanently. */
export const RemoveQuery = z.object({
  purge: z.enum(["true", "false"]).optional(),
})
export type RemoveQuery = z.infer<typeof RemoveQuery>

/** Approving a pending memory applies only to the revision the owner read. */
export const ApproveQuery = z.object({
  expectedRevision: z.coerce.number().int().positive().optional(),
})
export type ApproveQuery = z.infer<typeof ApproveQuery>

/** Per-user memory preference: opting out stops recall and memory tools for that account. */
export const Preferences = z.object({
  optedOut: z.boolean().default(false),
})
export type Preferences = z.infer<typeof Preferences>

export const PreferencesInput = z.object({
  optedOut: z.boolean(),
})
export type PreferencesInput = z.infer<typeof PreferencesInput>

/** One exported memory with its complete revision history, oldest first. */
export const ExportedMemory = z.object({
  memory: Info,
  versions: z.array(Info),
})
export type ExportedMemory = z.infer<typeof ExportedMemory>

/** A user's complete memory export: current entries and every stored revision. */
export const Export = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  memories: z.array(ExportedMemory),
})
export type Export = z.infer<typeof Export>

/** Aggregate counts and usage without memory text, shown to admins in Studio. */
export const Counts = z.object({
  entries: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  invalid: z.number().int().nonnegative(),
  revisions: z.number().int().nonnegative(),
  characters: z.number().int().nonnegative(),
})
export type Counts = z.infer<typeof Counts>

/** Shared and personal memory counts for one agent, never including private memory text. */
export const Stats = z.object({
  shared: Counts,
  personal: Counts,
})
export type Stats = z.infer<typeof Stats>

/** Whether an entry's retention has run out. */
export function expired(entry: { expiresAt?: string }, now = Date.now()) {
  return entry.expiresAt !== undefined && Date.parse(entry.expiresAt) <= now
}

/** The text an agent reads: a bare number or true/false preference is meaningless without its key. */
export function promptText(entry: { kind?: Kind; topic?: string; text: string }) {
  const bare = /^(true|false|-?\d+(\.\d+)?)$/.test(entry.text)
  return entry.kind === "preference" && entry.topic && bare ? `${entry.topic}: ${entry.text}` : entry.text
}

/** The namespace for an agent run, or undefined when memory is disabled or has no valid owner. */
export function namespace(settings: Settings, ids: { userID?: string; agentID?: string }) {
  if (settings.scope === "none") return undefined
  if (settings.scope === "user") return ids.userID ? `user:${ids.userID}` : undefined
  if (ids.userID && ids.agentID) return `user:${ids.userID}/agent:${ids.agentID}`
  return ids.agentID ? sharedNamespace(ids.agentID) : undefined
}

/** The single namespace holding an agent's shared memory. */
export function sharedNamespace(agentID: string) {
  return `agent:${agentID}`
}

/** The agent a per-agent personal or shared namespace belongs to; undefined for user-wide memory. */
export function agentOfNamespace(namespace: string) {
  return /^(?:user:[^/]+\/)?agent:(.+)$/.exec(namespace)?.[1]
}

/** Whether a namespace belongs to this user's memory (shared with agents or per agent). */
export function ownedNamespace(namespace: string, userID: string) {
  return namespace === `user:${userID}` || namespace.startsWith(`user:${userID}/`)
}

const REDACTED = "***"

const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b((?:sk|rk|pk)-[A-Za-z0-9_-]{16,})\b/g,
  /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(AIza[0-9A-Za-z_-]{30,})\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}=*/gi,
  /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
  /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token)\s*([:=])\s*([^\s,;]+)/gi,
]

/** Redacts common credential shapes and known secret values from memory text before storing or emitting it. */
export function redact(text: string, known: readonly string[] = []) {
  const withValues = known
    .filter((secret) => secret.length > 0)
    .toSorted((a, b) => b.length - a.length)
    .reduce((value, secret) => value.replaceAll(secret, REDACTED), text)
  return SECRET_PATTERNS.reduce((value, pattern) => {
    if (pattern.source.startsWith("\\b([a-z]")) {
      // URL credentials: keep the scheme and user, hide the password.
      return value.replace(pattern, (_match, scheme: string, user: string) => `${scheme}${user}:${REDACTED}@`)
    }
    if (pattern.source.startsWith("\\b(Bearer")) {
      return value.replace(pattern, (_match, prefix: string) => `${prefix}${REDACTED}`)
    }
    if (pattern.source.startsWith("\\b(password")) {
      return value.replace(pattern, (_match, key: string, separator: string, secret: string) =>
        secret === REDACTED ? `${key}${separator}${secret}` : `${key}${separator}${REDACTED}`,
      )
    }
    return value.replace(pattern, REDACTED)
  }, withValues)
}
