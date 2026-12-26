export * as Redact from "./redact"

import type { Event } from "@xone/contracts/event"

/** Every known secret value and the encoded forms it can take in text, longest first so no shorter match masks one. */
export function variants(secrets: readonly string[]): string[] {
  return ordered(secrets)
}

/** Shorter pieces of base64 or hex would also match ordinary text. */
const MIN_ENCODED = 8

const cache = new WeakMap<readonly string[], { secrets: string[]; variants: string[] }>()

function ordered(secrets: readonly string[]): string[] {
  const cached = cache.get(secrets)
  if (cached && cached.secrets.length === secrets.length && cached.secrets.every((entry, at) => entry === secrets[at]))
    return cached.variants
  const variants = [...new Set(secrets.filter((secret) => secret.length > 0).flatMap(formsOf))]
    .filter((value) => value.length > 0)
    .toSorted((a, b) => b.length - a.length)
  cache.set(secrets, { secrets: [...secrets], variants })
  return variants
}

function formsOf(secret: string): string[] {
  const uri = encodeURIComponent(secret)
  const form = new URLSearchParams([["v", secret]]).toString().slice(2)
  const lowerEscapes = (text: string) => text.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase())
  const bytes = new TextEncoder().encode(secret)
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  const encoded = [hex, hex.toUpperCase(), ...base64Forms(bytes)].filter((value) => value.length >= MIN_ENCODED)
  return [secret, uri, form, lowerEscapes(uri), lowerEscapes(form), JSON.stringify(secret).slice(1, -1), ...encoded]
}

/**
 * The secret in base64 and base64url, on its own and inside a longer value such as `user:secret`. What comes before it
 * shifts its bits by 0, 1 or 2 bytes, so each shift gives the characters that depend on the secret alone.
 */
function base64Forms(bytes: Uint8Array): string[] {
  const encode = (input: Uint8Array) => btoa([...input].map((byte) => String.fromCharCode(byte)).join(""))
  const inside = [0, 1, 2].map((shift) =>
    encode(new Uint8Array([...new Uint8Array(shift), ...bytes])).slice(
      Math.ceil((shift * 8) / 6),
      Math.floor(((shift + bytes.length) * 8) / 6),
    ),
  )
  const whole = encode(bytes)
  return [whole, whole.replace(/=+$/, ""), ...inside].flatMap((value) => [
    value,
    value.replaceAll("+", "-").replaceAll("/", "_"),
  ])
}

function replace(text: string, variants: readonly string[]): string {
  return variants.reduce((result, secret) => result.replaceAll(secret, "***"), text)
}

/** Replaces every known secret value in `text`, including its encoded forms, with `***`. */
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
 * Redacts live streamed deltas without leaking a secret split across chunks. It holds back only text that a secret
 * could still start with, and flushes it when the run closes.
 */
export function ephemeral(knownSecrets: (runID: string) => readonly string[]): EphemeralRedactor {
  const buffers = new Map<string, { step: number; text: string }>()
  const drain = (chunk: string, secrets: readonly string[]) => {
    if (!secrets.length) return { output: chunk, rest: "" }
    let output = ""
    let rest = chunk
    while (rest) {
      // More text may still complete a form that starts here, so wait for it before settling for a shorter one.
      if (secrets.some((secret) => secret.length > rest.length && secret.startsWith(rest))) break
      const match = secrets.find((secret) => rest.startsWith(secret))
      output += match ? "***" : rest[0]
      rest = rest.slice(match ? match.length : 1)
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
