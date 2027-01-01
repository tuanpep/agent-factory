export * as AuditReport from "./audit"

import { Redact } from "@xone/agent/redact"
import type { Store } from "@xone/agent/store"
import { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Toolbox } from "@xone/contracts/toolbox"
import { z } from "zod"

import type { AuditStore } from "./audit-store"
import type { IdentityStore } from "./identity-store"

const MAX_RUNS = 10_000
const DEFAULT_LIMIT = 1_000

/** What `IdentityStore.oauthEvent` and a denial write in `detail`. Any other key is dropped. */
const OAuthDetail = z.object({
  clientID: z.string(),
  grantID: z.string().optional(),
  host: z.string(),
  reason: z.string().optional(),
  actorID: z.string().optional(),
})

/** MCP sign-in events live in the account log; this puts one in the export's shape. */
export function oauthRecords(event: IdentityStore.StoredAuthEvent): Audit.AuthRecord[] {
  const type = Audit.AuthType.safeParse(event.type)
  if (!type.success || !type.data.startsWith("oauth.")) return []
  const { reason, actorID, ...detail } = OAuthDetail.parse(JSON.parse(event.detail ?? "{}"))
  const reused = type.data === "oauth.code_reused" || type.data === "oauth.refresh_reused"
  // The person's own answers name them; an admin ending the connection is in `actorID`. Who else ended it, or replayed a
  // value, is not stored.
  const own = type.data === "oauth.granted" || type.data === "oauth.denied" || reason === "person"
  return [
    {
      seq: event.seq,
      time: event.time,
      type: type.data,
      actor: own ? event.userID : (actorID ?? null),
      subject: event.userID,
      ip: null,
      userAgent: null,
      outcome: reused ? "error" : "ok",
      reason: reason ?? null,
      ...detail,
    },
  ]
}

/**
 * Auth audit export from the append-only store and the account log's MCP sign-in events, newest first. Filters by user
 * (actor or subject), type and time range. Records never carry passwords, codes, tokens or digests.
 */
export async function auth(
  store: AuditStore.Store,
  query: Audit.AuthQuery = {},
  events: readonly IdentityStore.StoredAuthEvent[] = [],
): Promise<Audit.AuthExport> {
  const parsed = Audit.AuthQuery.parse(query)
  const from = parsed.from === undefined ? undefined : Date.parse(parsed.from)
  const to = parsed.to === undefined ? undefined : Date.parse(parsed.to)
  const all: Audit.AuthRecord[] = [...(await store.list()), ...events.flatMap(oauthRecords)]
  const records = all.filter((record) => {
    if (parsed.user !== undefined && record.actor !== parsed.user && record.subject !== parsed.user) return false
    if (parsed.type !== undefined && record.type !== parsed.type) return false
    const time = Date.parse(record.time)
    if (from !== undefined && !Number.isNaN(from) && time < from) return false
    if (to !== undefined && !Number.isNaN(to) && time > to) return false
    return true
  })
  const ordered = records.toSorted((a, b) => b.time.localeCompare(a.time) || b.seq - a.seq)
  const limit = parsed.limit ?? DEFAULT_LIMIT
  const truncated = ordered.length > limit
  const items = ordered.slice(0, limit).map((record): Audit.AuthRecord => ({
    seq: record.seq,
    time: record.time,
    type: record.type,
    actor: record.actor,
    subject: record.subject,
    ip: record.ip,
    userAgent: record.userAgent,
    outcome: record.outcome,
    reason: record.reason,
    ...(record.clientID === undefined ? {} : { clientID: record.clientID }),
    ...(record.grantID === undefined ? {} : { grantID: record.grantID }),
    ...(record.host === undefined ? {} : { host: record.host }),
  }))
  return { generatedAt: new Date().toISOString(), items, truncated }
}

/**
 * Configuration audit export from the append-only store, newest first. Filters by actor, type, target and time range.
 * Records carry identifiers, version and content hash, and for a few settings their old and new values. Content and
 * secrets never enter the store.
 */
export async function config(store: AuditStore.Store, query: Audit.ConfigQuery = {}): Promise<Audit.ConfigExport> {
  const parsed = Audit.ConfigQuery.parse(query)
  const from = parsed.from === undefined ? undefined : Date.parse(parsed.from)
  const to = parsed.to === undefined ? undefined : Date.parse(parsed.to)
  const records = (await store.listConfig()).filter((record) => {
    if (parsed.actor !== undefined && record.actor !== parsed.actor) return false
    if (parsed.type !== undefined && record.type !== parsed.type) return false
    if (parsed.target !== undefined && record.target !== parsed.target) return false
    const time = Date.parse(record.time)
    if (from !== undefined && !Number.isNaN(from) && time < from) return false
    if (to !== undefined && !Number.isNaN(to) && time > to) return false
    return true
  })
  const ordered = records.toSorted((a, b) => b.time.localeCompare(a.time) || b.seq - a.seq)
  const limit = parsed.limit ?? DEFAULT_LIMIT
  const truncated = ordered.length > limit
  const items = ordered.slice(0, limit).map((record): Audit.ConfigRecord => ({
    seq: record.seq,
    time: record.time,
    type: record.type,
    actor: record.actor,
    target: record.target,
    version: record.version,
    hash: record.hash,
    ...(record.contributors ? { contributors: record.contributors } : {}),
    ...(record.change ? { change: record.change } : {}),
  }))
  return { generatedAt: new Date().toISOString(), items, truncated }
}

/**
 * Toolbox call audit trail from stored run events. Includes only calls that carry a toolbox pin; never includes tool
 * output, arguments or the run task. Every string is redacted with the supplied known secret values.
 */
export async function toolboxCalls(
  runs: Store.Store,
  query: Audit.Query = {},
  secrets: readonly string[] | ((call: Audit.Call) => readonly string[]) = [],
  /** Runs left out of the trail: a personal agent's calls name what its owner worked on. */
  hidden: (agentID: string, run: { userID?: string; createdAt?: string }) => boolean = () => false,
): Promise<Audit.Export> {
  const parsed = Audit.Query.parse(query)
  const from = parsed.from === undefined ? undefined : Date.parse(parsed.from)
  const to = parsed.to === undefined ? undefined : Date.parse(parsed.to)
  const candidates = (
    parsed.runID
      ? [await runs.get(parsed.runID)].filter((run): run is NonNullable<typeof run> => run !== undefined)
      : await runs.list(MAX_RUNS)
  ).filter((run) => !hidden(run.agentID, run) && (parsed.origin === undefined || run.origin?.kind === parsed.origin))
  const calls: Audit.Call[] = []
  for (const run of candidates) {
    const events = await runs.events(run.id)
    for (const event of events) {
      if (event.type !== "tool.finished") continue
      const pin = event.pin
      if (!pin?.toolboxID) continue
      if (parsed.toolboxID !== undefined && pin.toolboxID !== parsed.toolboxID) continue
      const time = Date.parse(event.time)
      if (from !== undefined && !Number.isNaN(from) && time < from) continue
      if (to !== undefined && !Number.isNaN(to) && time > to) continue
      calls.push({
        runID: event.runID,
        seq: event.seq,
        time: event.time,
        callID: event.callID,
        tool: event.tool,
        toolboxID: pin.toolboxID,
        ...(pin.toolboxVersion === undefined ? {} : { toolboxVersion: pin.toolboxVersion }),
        ...(pin.definitionHash === undefined ? {} : { definitionHash: pin.definitionHash }),
        ...(run.origin ? { origin: run.origin } : {}),
        targets: event.resources ?? [],
        approval: event.approval ?? "none",
        outcome: event.isError ? "error" : "ok",
        durationMs: event.durationMs,
      })
    }
  }
  const ordered = calls.toSorted(
    (a, b) => b.time.localeCompare(a.time) || b.runID.localeCompare(a.runID) || b.seq - a.seq,
  )
  const limit = parsed.limit ?? DEFAULT_LIMIT
  const truncated = ordered.length > limit
  const items = ordered.slice(0, limit).map((call): Audit.Call => {
    const values = typeof secrets === "function" ? secrets(call) : secrets
    const redact = (text: string) => Redact.text(text, values)
    return {
      ...call,
      runID: redact(call.runID),
      time: redact(call.time),
      callID: redact(call.callID),
      tool: redact(call.tool),
      ...(call.toolboxID === undefined ? {} : { toolboxID: redact(call.toolboxID) }),
      ...(call.definitionHash === undefined ? {} : { definitionHash: redact(call.definitionHash) }),
      targets: call.targets.map(redact),
    }
  })
  return { generatedAt: new Date().toISOString(), items, truncated }
}

/** Lifecycle actions recorded when a published version is deprecated, yanked or undeprecated. */
export type LifecycleAction = "deprecate" | "yank" | "undeprecate"

/** One lifecycle audit entry. Carries identifiers and timestamps only, never spec content or secret values. */
export interface LifecycleEntry {
  at: string
  action: LifecycleAction
  toolboxID: string
  version: number
  semver: Toolbox.SemVer
  actorID: string
  actorName: string
  actorRole: Auth.Role
}

/** Receives lifecycle audit entries so an app can persist or export them. */
export type LifecycleSink = (entry: LifecycleEntry) => void | Promise<void>

export function lifecycleEntry(input: Omit<LifecycleEntry, "at">): LifecycleEntry {
  return { at: new Date().toISOString(), ...input }
}
