export * as Transform from "./transform"

import type { Transform as Contract } from "@xone/contracts/transform"

import type { Guard } from "./guard"
import type { Model } from "./model"
import { Tool } from "./tool"

/** What one transform did to one value: its identity and outcome, never the value. */
export interface Entry {
  transformID: string
  transform: Contract.Type
  stage: Contract.Stage
  outcome: Contract.Outcome
  reason?: Contract.Reason
}

/** Platform policy over a value, which may redact or stop it. */
export type Check = (content: string) => Promise<Guard.Outcome>

export interface Result {
  /** The value to use. It passed `check`, or is what was passed in. */
  content: string
  records: Entry[]
  findings: Guard.Finding[]
  /** Set when nothing of this value may be used. `trip` also ends the run. */
  stopped?: { action: "block" | "trip"; message: string }
}

/** The transforms of one stage, in their order. */
export function at(
  transforms: readonly Contract.Info[] | undefined,
  stage: Contract.Stage,
  tool?: string,
): Contract.Info[] {
  return (transforms ?? [])
    .filter((entry) => entry.stage === stage && (!entry.tools || (tool !== undefined && entry.tools.includes(tool))))
    .toSorted((a, b) => a.order - b.order)
}

/**
 * Applies the transforms of one stage to a value that platform policy has already passed. Each changed value is
 * checked again before anything may use it, so the value a failed optional transform falls back to is always a
 * checked one. A policy refusal always stops; a transform's own failure stops unless it is optional.
 */
export async function run(
  transforms: readonly Contract.Info[],
  content: string,
  required: {
    check: Check
    /** A check the value must still pass, such as the declared output schema. */
    valid?: (content: string) => boolean
  },
): Promise<Result> {
  let current = content
  const records: Entry[] = []
  const findings: Guard.Finding[] = []
  const stop = (entry: Contract.Info, reason: Contract.Reason, action: "block" | "trip" = "block"): Result => {
    records.push(record(entry, "stopped", reason))
    return { content: current, records, findings, stopped: { action, message: blocked(entry.id, reason) } }
  }
  for (const entry of transforms) {
    const next = apply(entry, current)
    const failure =
      next === undefined
        ? "invalid"
        : next === current
          ? undefined
          : next.length > entry.maxChars
            ? "size"
            : required.valid && !required.valid(next)
              ? "schema"
              : undefined
    if (failure) {
      if (entry.onFailure === "stop") return stop(entry, failure)
      records.push(record(entry, "skipped", failure))
      continue
    }
    if (next === current) {
      // A value over the cap is a failure even when there is nothing to change.
      if (current.length > entry.maxChars) {
        if (entry.onFailure === "stop") return stop(entry, "size")
        records.push(record(entry, "skipped", "size"))
      } else records.push(record(entry, "unchanged"))
      continue
    }
    const outcome = await required.check(next!)
    findings.push(...outcome.findings)
    if (outcome.action === "block" || outcome.action === "trip") return stop(entry, "policy", outcome.action)
    // A redaction can break what the value must satisfy, and there is no safe value to fall back to then.
    if (outcome.content !== next && required.valid && !required.valid(outcome.content)) return stop(entry, "schema")
    current = outcome.content
    records.push(record(entry, "applied"))
  }
  return { content: current, records, findings }
}

/** `<untrusted_data>` around a tool result, which trimming must keep whole. */
export const ENVELOPE = /^(<untrusted_data [^>]*>\n)([\s\S]*)(\n<\/untrusted_data>)$/

/**
 * Shortens what earlier steps left in a request. The messages keep their number and order, so context selection
 * works on the result as on any conversation, and the latest step is sent whole. The conversation itself is not
 * changed. Each shortened text is checked again; a refusal stops the request.
 */
export async function trim(
  transforms: readonly Contract.Info[],
  messages: readonly Model.Message[],
  check: (role: "tool" | "assistant", content: string) => Promise<Guard.Outcome>,
): Promise<{
  messages: Model.Message[]
  records: Entry[]
  findings: Guard.Finding[]
  stopped?: Result["stopped"]
}> {
  const latest = messages.findLastIndex((message) => message.role === "assistant")
  const current = [...messages]
  const records: Entry[] = []
  const findings: Guard.Finding[] = []
  for (const entry of transforms) {
    const role = entry.type === "trim.tool_results" ? "tool" : "assistant"
    let applied = false
    for (const [index, message] of current.entries()) {
      if (index >= latest || message.role !== role || typeof message.content !== "string") continue
      const [, open = "", inner = message.content, close = ""] = ENVELOPE.exec(message.content) ?? []
      const shorter = Tool.truncate(inner, entry.maxChars)
      if (shorter.length >= inner.length) continue
      const outcome = await check(role, `${open}${shorter}${close}`)
      findings.push(...outcome.findings)
      if (outcome.action === "block" || outcome.action === "trip") {
        records.push(record(entry, "stopped", "policy"))
        const stopped = { action: outcome.action, message: blocked(entry.id, "policy") }
        return { messages: current, records, findings, stopped }
      }
      current[index] = { ...message, content: outcome.content }
      applied = true
    }
    records.push(record(entry, applied ? "applied" : "unchanged"))
  }
  return { messages: current, records, findings }
}

const FAILURES: Readonly<Record<Contract.Reason, string>> = {
  invalid: "it could not read the value",
  size: "the result is over its size limit",
  schema: "the result no longer matches the required schema",
  policy: "the result is not allowed",
}

function blocked(id: string, reason: Contract.Reason) {
  return `Blocked by transform '${id}': ${FAILURES[reason]}.`
}

function record(entry: Contract.Info, outcome: Contract.Outcome, reason?: Contract.Reason): Entry {
  return {
    transformID: entry.id,
    transform: entry.type,
    stage: entry.stage,
    outcome,
    ...(reason === undefined ? {} : { reason }),
  }
}

/** The transformed value, the value itself when nothing changes, or undefined when it cannot be read. */
function apply(entry: Contract.Info, content: string): string | undefined {
  if (entry.stage === "input") return textOf(entry.type)(content)
  const value = parse(content)
  if (value === undefined || value === null || typeof value !== "object") return undefined
  const paths = entry.fields?.map((field) => field.split("."))
  const changed =
    entry.type === "project.pick"
      ? pick(value, paths!)
      : entry.type === "project.omit"
        ? omit(value, paths!)
        : normalize(value, paths, textOf(entry.type))
  if (changed === undefined) return undefined
  // Unchanged documents keep the text they had, so nothing is rewritten by re-serializing it.
  return JSON.stringify(changed) === JSON.stringify(value) ? content : JSON.stringify(changed)
}

/** How a normalizer changes one string; undefined when the string cannot be read. */
function textOf(type: Contract.Type): (text: string) => string | undefined {
  if (type === "normalize.unicode") return (text) => text.normalize("NFKC")
  if (type === "normalize.whitespace")
    return (text) =>
      text
        .replace(/[^\S\n]+/g, " ")
        .replace(/ ?\n ?/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
  return (text) => URL.parse(text)?.href
}

/** Applies `change` to the strings at `paths`, or to every string without them. */
function normalize(
  value: unknown,
  paths: readonly string[][] | undefined,
  change: (text: string) => string | undefined,
): unknown {
  const here = !paths || paths.some((path) => !path.length)
  if (!here && !paths.length) return value
  if (typeof value === "string") return here ? change(value) : value
  if (Array.isArray(value)) {
    const items = value.map((item) => normalize(item, paths, change))
    return items.includes(undefined) ? undefined : items
  }
  if (!isObject(value)) return value
  const entries = Object.entries(value).map(
    ([key, item]) => [key, normalize(item, here ? undefined : below(paths, key), change)] as const,
  )
  return entries.some(([, item]) => item === undefined) ? undefined : Object.fromEntries(entries)
}

function pick(value: unknown, paths: readonly string[][]): unknown {
  if (Array.isArray(value)) return value.map((item) => pick(item, paths))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const rest = below(paths, key)
      if (rest.some((path) => !path.length)) return [[key, item]]
      // A deeper path says nothing about a plain value, which is therefore not kept.
      return rest.length && item !== null && typeof item === "object" ? [[key, pick(item, rest)]] : []
    }),
  )
}

function omit(value: unknown, paths: readonly string[][]): unknown {
  if (Array.isArray(value)) return value.map((item) => omit(item, paths))
  if (!isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => {
      const rest = below(paths, key)
      if (rest.some((path) => !path.length)) return []
      return [[key, rest.length ? omit(item, rest) : item]]
    }),
  )
}

function below(paths: readonly string[][], key: string): string[][] {
  return paths.filter((path) => path[0] === key).map((path) => path.slice(1))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function parse(content: string): unknown {
  try {
    return JSON.parse(content)
  } catch {
    return undefined
  }
}
