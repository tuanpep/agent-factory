export * as SensitiveData from "./sensitive-data"

import type { Guard } from "@xone/agent/guard"
import { Guardrail } from "@xone/agent/guardrail"
import type { Guardrail as Contract } from "@xone/contracts/guardrail"
import type { Settings } from "@xone/contracts/settings"

import { Extract } from "./extract"

export const GUARD_ID = "platform-sensitive-data"

type Fact = "config.sensitive.observed" | "config.sensitive.redacted" | "config.sensitive.refused"

/** Where the policy looks: the guard stages, and files as they arrive. */
export type Place = Guard.Stage | "upload"

export interface Input {
  settings: () => Settings.Info
  /** Keeps one audit fact: where and which kinds of data, never the matched values. */
  record: (type: Fact, target: string) => Promise<unknown>
}

export type Service = ReturnType<typeof create>

/**
 * The platform's sensitive data policy, read from settings at each check. Observe records the kinds of data found;
 * enforce redacts or blocks them.
 */
export function create(deps: Input) {
  /** Facts already recorded today by this process. */
  const recorded = new Set<string>()
  const policy = () => deps.settings().sensitiveData
  const enforced = () => policy().mode === "enforce"

  const record = (type: Fact, place: Place, types: readonly Contract.PiiType[]) => {
    const target = `${place} ${[...types].sort().join(",")}`
    const key = `${new Date().toISOString().slice(0, 10)} ${type} ${target}`
    if (recorded.has(key)) return
    recorded.add(key)
    void deps.record(type, target).catch((cause: unknown) => {
      recorded.delete(key)
      console.error("Could not record a sensitive data fact.", cause)
    })
  }

  const reason = (types: readonly Contract.PiiType[]) => `Personal data detected (${types.join(", ")}).`

  const redactor = (action: "redact" | "block" = "redact") =>
    Guardrail.compile(
      { type: "pii", action, types: policy().types, stages: ["output"], onError: "block" },
      { id: GUARD_ID },
    )

  async function redacted(content: string): Promise<string> {
    const verdict = await redactor().check({ stage: "output", content, runID: "" })
    return verdict.action === "redact" ? verdict.content : content
  }

  /** What one piece of content becomes. `refused` names the kinds found, never the values. */
  async function screen(place: Place, content: string): Promise<{ content: string } | { refused: string }> {
    const types = Guardrail.piiFound(content, policy().types)
    if (!types.length) return { content }
    if (!enforced()) {
      record("config.sensitive.observed", place, types)
      return { content }
    }
    if (policy().action === "block") {
      record("config.sensitive.refused", place, types)
      return { refused: reason(types) }
    }
    record("config.sensitive.redacted", place, types)
    return { content: await redacted(content) }
  }

  /** Watches streamed output without holding any of it back. */
  function watch(): Guard.Stream {
    let seen = ""
    return {
      push(delta) {
        seen += delta
        return { content: delta }
      },
      end() {
        const types = Guardrail.piiFound(seen, policy().types)
        if (types.length) record("config.sensitive.observed", "output", types)
        seen = ""
        return { content: "" }
      },
    }
  }

  const guard: Guard.Guard = {
    id: GUARD_ID,
    stages: ["input", "tool.output", "output", "memory.write"],
    onError: "block",
    perValue: true,
    async check(input) {
      const types = Guardrail.piiFound(input.content, policy().types)
      if (!types.length) return { action: "allow" }
      if (!enforced()) {
        record("config.sensitive.observed", input.stage, types)
        return { action: "allow" }
      }
      if (policy().action === "block") {
        record("config.sensitive.refused", input.stage, types)
        return { action: "block", reason: reason(types) }
      }
      return { action: "redact", content: await redacted(input.content), reason: reason(types) }
    },
    // Read for each reply: a guard without a stream holds the whole answer back, which only blocking needs.
    get stream() {
      if (!enforced()) return watch
      return policy().action === "block" ? undefined : redactor().stream
    },
  }

  /**
   * A file as it arrives. Text is rewritten when redacting; another format cannot be, so it is kept as it is and what
   * a tool reads out of it is screened then. Blocking refuses either.
   */
  async function file(
    name: string,
    bytes: Uint8Array<ArrayBuffer>,
  ): Promise<{ bytes: Uint8Array<ArrayBuffer> } | { refused: string }> {
    const text = decoded(bytes)
    if (text !== undefined) {
      const screened = await screen("upload", text)
      if ("refused" in screened) return screened
      return { bytes: screened.content === text ? bytes : new TextEncoder().encode(screened.content) }
    }
    const extracted = await Extract.document(bytes, name).catch(() => undefined)
    const screened = extracted && (await screen("upload", extracted.text))
    return screened && "refused" in screened ? screened : { bytes }
  }

  return {
    guard,
    screen,
    file,
    /** Text already stored, read again: redacted once enforced, whatever the action, since it cannot be refused now. */
    stored: async (content: string) => (enforced() ? redacted(content) : content),
  }
}

/** The bytes as text, when they are text. */
function decoded(bytes: Uint8Array): string | undefined {
  if (bytes.subarray(0, 4).every((byte, index) => byte === "%PDF".charCodeAt(index))) return undefined
  if (bytes.includes(0)) return undefined
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}
