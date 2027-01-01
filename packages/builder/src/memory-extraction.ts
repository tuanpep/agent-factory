export * as MemoryExtraction from "./memory-extraction"

import type { Agent } from "@xone/agent/agent"
import type { Model } from "@xone/agent/model"
import { Engine } from "@xone/agent/engine"
import { Prompts } from "@xone/agent/prompts"
import type { Store } from "@xone/agent/store"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import type { Run } from "@xone/contracts/run"
import type { Settings as SettingsContract } from "@xone/contracts/settings"
import { z } from "zod"

import type { AgentStore } from "./agent-store"
import { MemoryStore } from "./memory-store"
import { Jobs } from "./memory-store/jobs"

const SUMMARY_PREFIX = /^\[Summary of earlier steps\]\s*/

/** Runs that ended in an error do not produce extraction jobs. */
const ERROR_STATUSES = new Set<Run.Status>(["failed", "interrupted"])

export interface Options {
  /** The run store, for finished runs and the messages the model saw. */
  runs: Pick<Store.Store, "list" | "messages">
  memories: MemoryStore.Store
  /** Compiled agents by ID, with their effective memory settings. */
  agents: { get(id: string): Agent.Info | undefined }
  /**
   * Agent definitions store: used when extraction.procedural is `agent` to open instruction draft proposals.
   * Never edits the agent head or published versions.
   */
  agentStore?: Pick<AgentStore.Store, "proposeInstruction" | "instructionDrafts">
  /** Live platform settings. */
  settings: () => SettingsContract.Info
  /** Returns the model to use for one run's extraction. */
  modelFor: (input: { agent: Agent.Info; run: Run.Info }) => Model.Info
  /** Durable job claims; defaults to an in-memory adapter. */
  jobs?: Jobs.Store
  /** This process's owner ID for job claims; defaults to a fresh `proc_` ID. */
  owner?: string
  /** How many recent runs one sweep checks; defaults to 500. */
  scanLimit?: number
  /** How long a claimed job may stay running before another process may take it over. */
  staleMs?: () => number
  now?: () => Date
  log?: (message: string) => void
}

export interface Extractor {
  /**
   * Claims and processes recent finished runs; returns how many jobs ran and failed. Passes never overlap: a call
   * made while one is running, or after `close`, does nothing and returns zeros.
   */
  runDue(): Promise<{ processed: number; failed: number }>
  /** Cancels the model call in flight and waits for the pass to end. Its job stays claimed until it goes stale. */
  close(): Promise<void>
}

const Candidate = z.object({
  text: z.string().min(1),
  topic: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
})
const CandidateReply = z.union([z.object({ candidates: z.array(Candidate) }), z.array(Candidate)])

const Decision = z.object({
  action: z.enum(["add", "update", "invalidate", "noop"]).catch("noop"),
  id: z.string().min(1).optional(),
  text: z.string().min(1).optional(),
  kind: Memory.Kind.optional(),
  topic: z.string().min(1).nullable().optional(),
})

interface ParsedCandidate {
  text: string
  kind: Memory.Kind
  topic?: string
}

interface RunContent {
  userMessages: string[]
  compactionSummary?: string
  finalAnswer: string
}

export function create(options: Options): Extractor {
  const jobs = options.jobs ?? Jobs.memory()
  const owner = options.owner ?? Id.create("process")
  const clock = options.now ?? (() => new Date())
  const staleMs = options.staleMs ?? (() => options.settings().recovery.leaseSeconds * 1000 * 2)
  const log = options.log ?? ((message: string) => console.error(message))
  const closing = new AbortController()
  let current: Promise<unknown> | undefined

  const processRun = async (run: Run.Info, settings: SettingsContract.Info) => {
    // Nobody said anything in a run that acts alone, and the person on record is not in it.
    if (run.parentRunID || Engine.actingAlone(run) || run.origin?.kind === "app") return
    if (ERROR_STATUSES.has(run.status as Run.Status)) return
    const agent = options.agents.get(run.agentID)
    if (!agent) return
    const memory = agent.memory ?? Memory.DEFAULT_SETTINGS
    const extraction = memory.extraction ?? Memory.DEFAULT_EXTRACTION
    if (!extraction.enabled || !extraction.topics.length) return
    if (memory.scope === "none" || memory.readOnly) return
    const namespace = Memory.namespace(memory, {
      ...(run.userID === undefined ? {} : { userID: run.userID }),
      agentID: run.agentID,
    })
    if (!namespace) return
    // A run without a user writes to the agent's shared memory, under the same access rules as the memory tools.
    const sharedAccess = namespace === Memory.sharedNamespace(run.agentID) ? (memory.shared?.access ?? "none") : "none"
    if (sharedAccess === "read") return
    // Skip before any model call; the store checks again in the same step as each write.
    const state = await options.memories.revocation(namespace)
    if (state.optedOut || MemoryStore.outdated(state, run.createdAt)) return
    const messages = (await options.runs.messages(run.id)) ?? []
    // Earlier turns in a session's history may still carry what was deleted or corrected, so read only this turn.
    const content = runContent(run, state.revokedAt ? [{ role: "user", content: run.task }] : messages)
    if (!content.userMessages.length && !content.compactionSummary && !content.finalAnswer) return
    const resolved = options.modelFor({ agent, run })
    const model: Model.Info = {
      ...resolved,
      generate: (request) => resolved.generate({ ...request, signal: closing.signal }),
    }
    const candidates = await extractCandidates(model, extraction.topics, content)
    const source: Memory.Source = {
      by: "extractor",
      runID: run.id,
      ...(run.userID === undefined ? {} : { userID: run.userID }),
    }
    const asOf = run.createdAt
    // As for the memory tools: writes after untrusted content, or into reviewed shared memory, wait for a person.
    const review = sharedAccess === "read_write" || messages.some(Prompts.hasUntrustedData)
    for (const candidate of candidates) {
      if (candidate.kind === "instruction") {
        await applyInstructionCandidate({
          memories: options.memories,
          agentStore: options.agentStore,
          agentID: run.agentID,
          namespace,
          candidate,
          extraction,
          source,
          asOf,
          review,
          settings,
          clock,
          log,
        }).catch(skipRefused(run.id, log))
        continue
      }
      await (
        review
          ? saveCandidate(options.memories, namespace, candidate, source, asOf, settings, clock, "pending")
          : applyCandidate(
              options.memories,
              namespace,
              candidate,
              extraction,
              source,
              asOf,
              model,
              settings,
              clock,
              log,
            )
      ).catch(skipRefused(run.id, log))
    }
    await maintainNamespace(options.memories, namespace, settings, clock)
  }

  const pass = async () => {
    const settings = options.settings()
    const runs = await options.runs.list(options.scanLimit ?? 500)
    let processed = 0
    let failed = 0
    for (const run of runs) {
      if (closing.signal.aborted) break
      if (run.status === "running" || ERROR_STATUSES.has(run.status as Run.Status)) continue
      const now = clock()
      const staleBefore = new Date(now.getTime() - Math.max(1, staleMs()))
      if (!(await jobs.claim(run.id, owner, now, staleBefore))) continue
      try {
        await processRun(run, settings)
        await jobs.complete(run.id, clock())
        processed++
      } catch (cause) {
        // Cut off by shutdown, not broken: a failed job is never retried, a stale claim is.
        if (closing.signal.aborted) break
        const message = cause instanceof Error ? cause.message : String(cause)
        await jobs.fail(run.id, message, clock())
        log(`Memory extraction for run '${run.id}' failed: ${message}`)
        failed++
      }
    }
    return { processed, failed }
  }

  return {
    async runDue() {
      if (current || closing.signal.aborted) return { processed: 0, failed: 0 }
      const running = pass().finally(() => {
        current = undefined
      })
      current = running
      return running
    },
    async close() {
      closing.abort()
      // The caller of runDue owns its errors.
      await current?.catch(() => {})
      await jobs.close()
    },
  }
}

/** A write the store refused is dropped and the job carries on; any other failure fails the job. */
function skipRefused(runID: string, log: (message: string) => void) {
  return (cause: unknown) => {
    if (!(cause instanceof MemoryStore.Refused)) throw cause
    log(`Memory extraction for run '${runID}' skipped a write: ${cause.message}`)
  }
}

/** Collects only user messages, the compaction summary and the final answer; never tool results. */
function runContent(run: Run.Info, messages: readonly Model.Message[]): RunContent {
  const userMessages: string[] = []
  const summaries: string[] = []
  for (const message of messages) {
    if (message.role !== "user" || message.from) continue
    const text = messageText(message.content).trim()
    if (!text) continue
    if (SUMMARY_PREFIX.test(text)) summaries.push(text.replace(SUMMARY_PREFIX, "").trim())
    else userMessages.push(text)
  }
  const finalAnswer = run.answer?.trim() ?? ""
  return {
    userMessages,
    ...(summaries.length ? { compactionSummary: summaries.join("\n\n") } : {}),
    finalAnswer,
  }
}

function messageText(content: string | Model.Part[]) {
  if (typeof content === "string") return content
  return content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
}

async function extractCandidates(
  model: Model.Info,
  topics: readonly Memory.Topic[],
  content: RunContent,
): Promise<ParsedCandidate[]> {
  const response = await model.generate({
    messages: [
      { role: "system", content: Prompts.memoryExtraction(topics) },
      { role: "user", content: JSON.stringify(content) },
    ],
  })
  // Thrown so the job is recorded as failed: part of a list would look like all of it.
  if (response.finishReason === "length") throw new Error("The model reply was cut off at the output limit.")
  const parsed = CandidateReply.safeParse(parseJson(response.message.content ?? ""))
  if (!parsed.success) return []
  const entries = Array.isArray(parsed.data) ? parsed.data : parsed.data.candidates
  const seen = new Set<string>()
  const candidates: ParsedCandidate[] = []
  for (const entry of entries) {
    const text = normalize(entry.text).slice(0, 500)
    if (!text) continue
    const label = entry.topic ?? entry.label
    const topic = label
      ? topics.find((candidate) => candidate.label.toLowerCase() === label.toLowerCase())
      : topics.length === 1
        ? topics[0]
        : undefined
    if (!topic) continue
    const key = `${topic.label.toLowerCase()}:${normalize(text).toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push({ text, kind: topic.kind, topic: topic.label })
  }
  return candidates
}

/**
 * Instruction candidates become procedural memory only after the same correction repeats across sessions.
 * Personal scope stores an ordinary instruction entry; agent target opens a draft proposal and never edits the prompt.
 */
async function applyInstructionCandidate(input: {
  memories: MemoryStore.Store
  agentStore?: Pick<AgentStore.Store, "proposeInstruction" | "instructionDrafts">
  agentID: string
  namespace: string
  candidate: ParsedCandidate
  extraction: Memory.Extraction
  source: Memory.Source
  asOf: string
  review: boolean
  settings: SettingsContract.Info
  clock: () => Date
  log: (message: string) => void
}) {
  const runID = input.source.runID
  if (!runID) return
  const text = normalize(input.candidate.text).slice(0, 500)
  if (!text) return
  const threshold = input.extraction.proceduralThreshold ?? Memory.DEFAULT_PROCEDURAL_THRESHOLD
  const procedural = input.extraction.procedural ?? "personal"
  const key = normalize(text).toLowerCase()

  const write = { source: input.source, asOf: input.asOf }

  if (procedural === "agent") {
    if (!input.agentStore) {
      input.log(
        `Memory extraction skipped an agent instruction draft for run '${runID}': no agent store is configured.`,
      )
      return
    }
    // Drafts live in another store, so this check cannot be one step with the write.
    const state = await input.memories.revocation(input.namespace)
    if (state.optedOut || MemoryStore.outdated(state, input.asOf)) return
    // Merge this run's evidence into one pending draft. The agent head and published versions stay unchanged.
    await input.agentStore.proposeInstruction(input.agentID, {
      text,
      evidenceRunIDs: [runID],
      now: input.clock(),
    })
    return
  }

  // Personal scope: wait until the same correction appears across enough sessions, then one ordinary instruction entry.
  // Evidence is the union of source.runID across the pending entry's revisions (each sighting updates source).
  const matches = await input.memories.list(input.namespace, { kind: "instruction", status: "all" })
  const same = matches.filter((entry) => normalize(entry.text).toLowerCase() === key && entry.status !== "invalid")
  const evidence = new Set<string>()
  for (const entry of same) {
    const history = await input.memories.versions(input.namespace, entry.id)
    for (const rev of history) {
      if (rev.source.runID) evidence.add(rev.source.runID)
    }
    if (entry.source.runID) evidence.add(entry.source.runID)
  }
  if (evidence.has(runID)) return
  evidence.add(runID)
  const topicPatch = input.candidate.topic === undefined ? {} : { topic: Memory.redact(input.candidate.topic) }
  const pending = same.find((entry) => entry.status === "pending")
  if (evidence.size < threshold || input.review) {
    if (pending) {
      await input.memories.update(input.namespace, pending.id, {
        text,
        kind: "instruction",
        status: "pending",
        expectedRevision: pending.revision,
        ...write,
        ...topicPatch,
      })
      return
    }
    await saveCandidate(
      input.memories,
      input.namespace,
      { ...input.candidate, text, kind: "instruction" },
      input.source,
      input.asOf,
      input.settings,
      input.clock,
      "pending",
    )
    return
  }
  const active = same.find((entry) => entry.status === "active")
  if (active) return
  if (pending) {
    await input.memories.update(input.namespace, pending.id, {
      text,
      kind: "instruction",
      status: "active",
      expectedRevision: pending.revision,
      ...write,
      ...topicPatch,
    })
    return
  }
  await saveCandidate(
    input.memories,
    input.namespace,
    { ...input.candidate, text, kind: "instruction" },
    input.source,
    input.asOf,
    input.settings,
    input.clock,
    "active",
  )
}

async function applyCandidate(
  memories: MemoryStore.Store,
  namespace: string,
  candidate: ParsedCandidate,
  extraction: Memory.Extraction,
  source: Memory.Source,
  asOf: string,
  model: Model.Info,
  settings: SettingsContract.Info,
  clock: () => Date,
  log: (message: string) => void,
) {
  if (!extraction.consolidate) {
    await saveCandidate(memories, namespace, candidate, source, asOf, settings, clock)
    return
  }
  const matches = await memories.list(namespace, { query: candidate.text, status: "active", limit: 5 })
  if (!matches.length) {
    await saveCandidate(memories, namespace, candidate, source, asOf, settings, clock)
    return
  }
  const response = await model.generate({
    messages: [
      { role: "system", content: Prompts.MEMORY_CONSOLIDATION },
      {
        role: "user",
        content: JSON.stringify({
          candidate: { text: candidate.text, kind: candidate.kind, topic: candidate.topic },
          existing: matches.map((entry) => ({
            id: entry.id,
            text: entry.text,
            kind: entry.kind,
            ...(entry.topic === undefined ? {} : { topic: entry.topic }),
          })),
        }),
      },
    ],
  })
  const parsed = Decision.safeParse(parseJson(response.message.content ?? ""))
  if (response.finishReason === "length" || !parsed.success) {
    log(`Memory extraction ignored an unreadable consolidation decision for run '${source.runID ?? "unknown"}'.`)
    return
  }
  const decision = parsed.data
  if (decision.action === "noop") return
  if (decision.action === "add") {
    await saveCandidate(memories, namespace, candidate, source, asOf, settings, clock)
    return
  }
  const matched = decision.id ? matches.find((entry) => entry.id === decision.id) : undefined
  if (!matched) return
  // The decision was made about this revision; a newer one, such as the user's edit, wins.
  const write = { source, asOf, expectedRevision: matched.revision }
  if (decision.action === "invalidate") {
    await memories.update(namespace, matched.id, { status: "invalid", ...write })
    return
  }
  const text = decision.text ? normalize(decision.text).slice(0, 500) : candidate.text
  if (!text) return
  const topic =
    decision.topic === null
      ? null
      : decision.topic === undefined
        ? candidate.topic
        : normalize(decision.topic).slice(0, 200)
  await memories.update(namespace, matched.id, {
    text,
    kind: decision.kind ?? candidate.kind,
    ...(topic === undefined ? {} : { topic: topic === null ? null : Memory.redact(topic) }),
    ...write,
  })
}

async function saveCandidate(
  memories: MemoryStore.Store,
  namespace: string,
  candidate: ParsedCandidate,
  source: Memory.Source,
  asOf: string,
  settings: SettingsContract.Info,
  clock: () => Date,
  status: Memory.Status = "active",
) {
  const retentionDays = settings.memory.retentionDays
  const expiresAt =
    retentionDays === undefined
      ? undefined
      : new Date(clock().getTime() + retentionDays * 24 * 60 * 60 * 1000).toISOString()
  await memories.save(namespace, candidate.text, {
    kind: candidate.kind,
    status,
    source,
    asOf,
    ...(candidate.topic === undefined ? {} : { topic: Memory.redact(candidate.topic) }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  })
  if (status !== "active") return
  const maxEntries = settings.memory.maxEntriesPerNamespace
  if (maxEntries === undefined) return
  const active = await memories.list(namespace, { status: "active" })
  for (const entry of active.slice(maxEntries)) {
    await memories
      .update(namespace, entry.id, { status: "invalid", source, expectedRevision: entry.revision })
      .catch(ignoreStale)
  }
}

async function maintainNamespace(
  memories: MemoryStore.Store,
  namespace: string,
  settings: SettingsContract.Info,
  clock: () => Date,
) {
  const retentionDays = settings.memory.retentionDays
  if (retentionDays === undefined) return
  const now = clock().getTime()
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000
  const active = await memories.list(namespace, { status: "active" })
  for (const entry of active) {
    const expired = entry.expiresAt !== undefined && Date.parse(entry.expiresAt) <= now
    // Age-based retention applies only to extractor-owned entries that have no explicit expiry of their own.
    const tooOld =
      entry.source.by === "extractor" && entry.expiresAt === undefined && Date.parse(entry.updatedAt) <= cutoff
    if (expired || tooOld) {
      await memories
        .update(namespace, entry.id, {
          status: "invalid",
          source: { by: "maintainer" },
          expectedRevision: entry.revision,
        })
        .catch(ignoreStale)
    }
  }
}

/** Upkeep leaves an entry that just changed for the next sweep. */
function ignoreStale(cause: unknown) {
  if (!(cause instanceof MemoryStore.Refused) || cause.reason !== "stale") throw cause
}

function normalize(text: string) {
  return text.replace(/\s+/g, " ").trim()
}

function parseJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
  const direct = tryParse(trimmed)
  if (direct !== undefined) return direct
  const start = trimmed.search(/[[{]/)
  if (start < 0) return undefined
  const end = Math.max(trimmed.lastIndexOf("]"), trimmed.lastIndexOf("}"))
  if (end <= start) return undefined
  return tryParse(trimmed.slice(start, end + 1))
}

function tryParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}
