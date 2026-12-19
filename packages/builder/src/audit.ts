export * as AuditReport from "./audit"

import type { Store } from "@xone/agent/store"
import { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Toolbox } from "@xone/contracts/toolbox"

const MAX_RUNS = 10_000
const DEFAULT_LIMIT = 1_000

/**
 * Toolbox call audit trail from stored run events. Includes only calls that carry a toolbox pin; never includes tool
 * output, arguments or the run task. Every string is redacted with the supplied known secret values.
 */
export async function toolboxCalls(
  runs: Store.Store,
  query: Audit.Query = {},
  secrets: readonly string[] | ((call: Audit.Call) => readonly string[]) = [],
): Promise<Audit.Export> {
  const parsed = Audit.Query.parse(query)
  const from = parsed.from === undefined ? undefined : Date.parse(parsed.from)
  const to = parsed.to === undefined ? undefined : Date.parse(parsed.to)
  const candidates = parsed.runID
    ? [await runs.get(parsed.runID)].filter((run): run is NonNullable<typeof run> => run !== undefined)
    : await runs.list(MAX_RUNS)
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
    const redact = (text: string) => redactText(text, values)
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

function redactText(text: string, secrets: readonly string[]) {
  return secrets
    .filter((secret) => secret.length > 0)
    .toSorted((a, b) => b.length - a.length)
    .reduce((result, secret) => result.replaceAll(secret, "***"), text)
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
