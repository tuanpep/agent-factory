export * as Screen from "./screen"

import { Guard } from "./guard"
import { Redact } from "./redact"

/**
 * What the loop may save or show. Everything a model or tool wrote goes through here before it becomes an event, a
 * message, a checkpoint or an answer.
 */
export interface Policy {
  /** The run's guards, engine-wide ones first. */
  guards: readonly Guard.Guard[]
  /** Secret values that must never be recorded, read at each check. */
  secrets: () => readonly string[]
}

export type Context = Omit<Guard.Input, "stage" | "content">

/** Stands in for tool arguments that must not be recorded. Still a JSON object, so providers accept it back. */
export const WITHHELD = JSON.stringify({ withheld: true })

/** A shared run of this many characters means a reason is repeating the content it is about. */
const QUOTE_LENGTH = 16

/**
 * Guards for one stage over plain text, with finding reasons made safe to publish. A line of a tool's output that is a
 * JSON document, such as MCP structured content, is first seen string by string as in `json`.
 */
export async function text(
  policy: Policy,
  guards: readonly Guard.Guard[],
  stage: Guard.Stage,
  content: string,
  context: Context,
): Promise<Guard.Outcome> {
  const each = stage === "tool.output" ? guards.filter((guard) => guard.perValue) : []
  const findings: Guard.Finding[] = []
  const lines: string[] = []
  let terminal: Guard.Outcome["action"] | undefined
  for (const line of content.split("\n")) {
    const parsed = !terminal && each.length && /^\s*[[{]/.test(line) ? parse(line) : undefined
    const seen = parsed === undefined ? undefined : await values(each, stage, parsed, context)
    findings.push(...(seen?.findings ?? []))
    terminal ??= seen?.terminal
    lines.push(seen?.document ?? line)
  }
  return whole(policy, guards, stage, content, context, { document: lines.join("\n"), findings, terminal })
}

/**
 * Guards for one stage over a JSON document. Deterministic guards first see each string as it reads, not as JSON
 * escapes it (a key after `\n` has no word boundary in the raw text), then every guard sees the whole document.
 */
export async function json(
  policy: Policy,
  guards: readonly Guard.Guard[],
  stage: Guard.Stage,
  raw: string,
  context: Context,
): Promise<Guard.Outcome> {
  const parsed = parse(raw)
  const each = guards.filter((guard) => guard.perValue)
  if (parsed === undefined || !each.length) return text(policy, guards, stage, raw, context)
  const seen = await values(each, stage, parsed, context)
  return whole(policy, guards, stage, raw, context, { ...seen, document: seen.document ?? raw })
}

/** The per-value guards over each string of a parsed document. `document` is set when one of them changed it. */
async function values(each: readonly Guard.Guard[], stage: Guard.Stage, parsed: unknown, context: Context) {
  const findings: Guard.Finding[] = []
  let terminal: Guard.Outcome["action"] | undefined
  const value = await mapStrings(parsed, async (part) => {
    if (terminal) return part
    const outcome = await Guard.evaluate(each, { ...context, stage, content: part })
    findings.push(...outcome.findings)
    if (outcome.action === "block" || outcome.action === "trip") terminal = outcome.action
    return outcome.content
  })
  const changed = JSON.stringify(value) !== JSON.stringify(parsed)
  return { document: changed ? JSON.stringify(value) : undefined, findings, terminal }
}

/** Every guard over the whole document, after what the per-value pass found and changed. */
async function whole(
  policy: Policy,
  guards: readonly Guard.Guard[],
  stage: Guard.Stage,
  raw: string,
  context: Context,
  seen: { document: string; findings: Guard.Finding[]; terminal?: Guard.Outcome["action"] },
): Promise<Guard.Outcome> {
  const { document, terminal } = seen
  const outcome = terminal ? undefined : await Guard.evaluate(guards, { ...context, stage, content: document })
  const all = [...seen.findings, ...(outcome?.findings ?? [])]
  return {
    action: terminal ?? (outcome!.action === "allow" && document !== raw ? "redact" : outcome!.action),
    content: outcome?.content ?? document,
    findings: await safe(policy, seen.findings.length ? unique(all) : all, raw, context),
  }
}

/** Removes known secrets from a JSON document or, when it is not one, from the text. Unchanged input stays as is. */
export function secrets(policy: Policy, raw: string): string {
  const values = policy.secrets()
  if (!values.length) return raw
  const parsed = parse(raw)
  if (parsed === undefined) return Redact.text(raw, values)
  const redacted = JSON.stringify(deep(parsed, values))
  return redacted === JSON.stringify(parsed) ? raw : redacted
}

/**
 * For text no guard stage covers, such as errors, guard reasons and summaries: the deterministic redactions of every
 * stage, then the known secrets. It never stops a run.
 */
export async function scrub(policy: Policy, value: string, context: Context): Promise<string> {
  let content = value
  for (const guard of policy.guards) {
    const stage = guard.stages[0]
    if (!guard.perValue || !stage) continue
    const verdict = await Promise.resolve()
      .then(() => guard.check({ ...context, stage, content }))
      .catch((): Guard.Verdict => (guard.onError === "allow" ? { action: "allow" } : { action: "block" }))
    if (verdict.action === "redact") content = verdict.content
    // A guard that only blocks cannot say which part to remove.
    else if (verdict.action !== "allow") return "[withheld]"
  }
  return Redact.text(content, policy.secrets())
}

/** True when a redactor would change any string in `value`. Opaque provider blobs are not text and are skipped. */
export async function sensitive(policy: Policy, value: unknown, context: Context): Promise<boolean> {
  let found = false
  await mapStrings(
    value,
    async (part) => {
      found ||= (await scrub(policy, part, context)) !== part
      return part
    },
    OPAQUE,
  )
  return found
}

const OPAQUE = new Set(["signature", "thought_signature", "encrypted_content", "data"])

async function safe(policy: Policy, findings: readonly Guard.Finding[], content: string, context: Context) {
  const safe: Guard.Finding[] = []
  for (const finding of findings) {
    const reason = await scrub(policy, finding.reason, context)
    safe.push({
      ...finding,
      reason: quotes(reason, content) ? `Stopped by guardrail '${finding.guardrailID}'.` : reason,
    })
  }
  return safe
}

/** A classifier or endpoint may answer with the text it judged, which the reason must not carry along. */
function quotes(reason: string, content: string) {
  return Array.from({ length: Math.max(0, reason.length - QUOTE_LENGTH + 1) }, (_, at) =>
    reason.slice(at, at + QUOTE_LENGTH),
  ).some((part) => content.includes(part))
}

function unique(findings: readonly Guard.Finding[]) {
  return [...new Map(findings.map((finding) => [`${finding.guardrailID}:${finding.action}`, finding])).values()]
}

function deep(value: unknown, values: readonly string[]): unknown {
  if (typeof value === "string") return Redact.text(value, values)
  if (Array.isArray(value)) return value.map((item) => deep(item, values))
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [Redact.text(key, values), deep(item, values)]))
}

/** Applies `change` to every string, keys included, one at a time. */
async function mapStrings(
  value: unknown,
  change: (part: string) => Promise<string>,
  skip: ReadonlySet<string> = new Set(),
): Promise<unknown> {
  if (typeof value === "string") return change(value)
  if (Array.isArray(value)) {
    const items: unknown[] = []
    for (const item of value) items.push(await mapStrings(item, change, skip))
    return items
  }
  if (value === null || typeof value !== "object") return value
  const entries: [string, unknown][] = []
  for (const [key, item] of Object.entries(value))
    entries.push(skip.has(key) ? [key, item] : [await change(key), await mapStrings(item, change, skip)])
  return Object.fromEntries(entries)
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}
