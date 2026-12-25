export * as Redact from "./redact"

import type { Event } from "@xone/contracts/event"

/** Every known secret value and the encoded forms it can take in text, longest first so no shorter match masks one. */
export function variants(secrets: readonly string[]): string[] {
  return ordered(secrets)
}

function ordered(secrets: readonly string[]): string[] {
  const variants = new Set<string>()
  for (const secret of secrets) {
    if (!secret) continue
    variants.add(secret)
    // As it reads inside a JSON string, where quotes, backslashes and newlines are escaped.
    variants.add(JSON.stringify(secret).slice(1, -1))
    variants.add(encodeURIComponent(secret))
    variants.add(new URLSearchParams([["v", secret]]).toString().slice(2))
  }
  return [...variants].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
}

function replace(text: string, variants: readonly string[]): string {
  return variants.reduce((result, secret) => result.replaceAll(secret, "***"), text)
}

/** Replaces every known secret value in `text`, including its URL- and JSON-encoded forms, with `***`. */
export function text(text: string, secrets: readonly string[]): string {
  return replace(text, ordered(secrets))
}

/** True when `text` contains any known secret value or one of its encoded forms. */
export function contains(text: string, secrets: readonly string[]): boolean {
  return ordered(secrets).some((secret) => text.includes(secret))
}

/** Redacts every string in a nested value. Object keys stay intact so schemas and records keep their shape. */
export function value(input: unknown, secrets: readonly string[]): unknown {
  if (typeof input === "string") return text(input, secrets)
  if (Array.isArray(input)) return input.map((item) => value(item, secrets))
  if (input && typeof input === "object")
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>).map(([key, item]) => [key, value(item, secrets)]),
    )
  return input
}

/**
 * Redacts secret values from a response body. JSON bodies are parsed and redacted by value so secrets containing
 * JSON-escaped characters (quotes, backslashes, control characters) are caught and syntax characters cannot corrupt
 * the JSON; other bodies are redacted as plain text.
 */
export function body(body: string, secrets: readonly string[]): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return text(body, secrets)
  }
  return JSON.stringify(value(parsed, secrets))
}

export interface EphemeralRedactor {
  redact(runID: string, event: Event.EphemeralInput): Event.EphemeralInput | Event.EphemeralInput[] | undefined
  flush(runID: string): Event.EphemeralInput | undefined
}

/**
 * Redacts live streamed deltas without leaking a secret split across chunks. It holds back at most the longest
 * secret variant's length minus one character and flushes the rest when the run closes.
 */
export function ephemeral(knownSecrets: (runID: string) => readonly string[]): EphemeralRedactor {
  const buffers = new Map<string, { step: number; text: string }>()
  const drain = (chunk: string, secrets: readonly string[]) => {
    if (!secrets.length) return { output: chunk, rest: "" }
    const max = secrets[0]!.length
    let output = ""
    let rest = chunk
    while (rest.length >= max) {
      const match = secrets.find((secret) => rest.startsWith(secret))
      if (match) {
        output += "***"
        rest = rest.slice(match.length)
      } else {
        output += rest[0]
        rest = rest.slice(1)
      }
    }
    return { output, rest }
  }
  return {
    redact(runID, event) {
      if (event.type !== "text.delta") return value(event, knownSecrets(runID)) as Event.EphemeralInput
      const secrets = ordered(knownSecrets(runID))
      const previous = buffers.get(runID)
      const events: Event.EphemeralInput[] = []
      if (previous && (!secrets.length || previous.step !== event.step)) {
        if (previous.text) {
          events.push({
            type: "text.delta",
            step: previous.step,
            delta: secrets.length ? replace(previous.text, secrets) : previous.text,
          })
        }
        buffers.delete(runID)
      }
      if (!secrets.length) {
        events.push(event)
        return events.length === 1 ? events[0] : events
      }
      const state = buffers.get(runID) ?? { step: event.step, text: "" }
      state.text += event.delta
      const { output, rest } = drain(state.text, secrets)
      state.text = rest
      buffers.set(runID, state)
      if (output) events.push({ ...event, delta: output })
      if (!events.length) return undefined
      return events.length === 1 ? events[0] : events
    },
    flush(runID) {
      const state = buffers.get(runID)
      if (!state) return undefined
      buffers.delete(runID)
      if (!state.text) return undefined
      return { type: "text.delta", step: state.step, delta: replace(state.text, ordered(knownSecrets(runID))) }
    },
  }
}
