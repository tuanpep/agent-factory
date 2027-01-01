export * as Processing from "./processing"

import type { Model } from "@xone/agent/model"
import type { Settings } from "@xone/contracts/settings"

/** Every kind of outbound call that carries company data. A new exit adds its kind here and asks `check`. */
export const KINDS = [
  "model",
  "judge",
  "embedding",
  "reranking",
  "ocr",
  "tool",
  "mcp",
  "guardrail",
  "channel",
  "webhook",
  "push",
  "telemetry",
] as const
export type Kind = (typeof KINDS)[number]

export class RefusedError extends Error {
  constructor(readonly host: string) {
    super(`Processing at '${host}' is not approved. An admin must state its location and approve it.`)
    this.name = "ProcessingRefused"
  }
}

export interface Input {
  settings: () => Settings.Info
  /** Keeps one observed or refused call as an audit fact: the kind and the host, never content. */
  record: (type: "config.processing.observed" | "config.processing.refused", target: string) => Promise<unknown>
}

export type Service = ReturnType<typeof create>

export function create(deps: Input) {
  /** Facts already recorded today by this process, so a busy service does not flood the log. */
  const recorded = new Set<string>()

  const service = (host: string) => deps.settings().processing.services.find((entry) => entry.host === host)

  /** False only when the call must not be made. A call to a service that is not approved is recorded either way. */
  function allows(kind: Kind, url: string | URL): boolean {
    const host = new URL(url).host
    if (service(host)?.approved) return true
    const enforce = deps.settings().processing.mode === "enforce"
    const type = enforce ? "config.processing.refused" : "config.processing.observed"
    const key = `${new Date().toISOString().slice(0, 10)} ${type} ${kind} ${host}`
    if (!recorded.has(key)) {
      recorded.add(key)
      void deps.record(type, `${kind} ${host}`).catch((cause: unknown) => {
        recorded.delete(key)
        console.error("Could not record a processing location fact.", cause)
      })
    }
    return !enforce
  }

  function check(kind: Kind, url: string | URL): void {
    if (!allows(kind, url)) throw new RefusedError(new URL(url).host)
  }

  return {
    allows,
    check,
    /** Whether an admin approved the service at this URL, whatever the mode. */
    approved: (url: string | URL) => service(new URL(url).host)?.approved === true,
    /** For an egress policy, which asks about each hop. */
    gate: (kind: Kind) => (url: URL) => check(kind, url),
    /** The stated location of the service at this URL, approved or not. */
    location: (url: string | URL) => service(new URL(url).host)?.location,
    /** Whether a builder may pick the service: everything while observing, approved ones only once enforced. */
    offered: (url: string | URL) =>
      deps.settings().processing.mode !== "enforce" || service(new URL(url).host)?.approved === true,
    /** An embedder that asks before each batch leaves. */
    embedder: (embedder: Model.Embedder, url: string): Model.Embedder => ({
      ...embedder,
      async embed(texts) {
        check("embedding", url)
        return embedder.embed(texts)
      },
    }),
  }
}
