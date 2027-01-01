export * as MemoryPolicy from "./memory-policy"

import { Guard } from "@xone/agent/guard"
import { Memory } from "@xone/contracts/memory"

import { MemoryStore } from "./memory-store"

export interface Options {
  /** The platform's allowlisted preference keys; empty allows any preference. */
  keys(): readonly Memory.PreferenceKey[]
  /** The mandatory memory-write guards, in evaluation order. */
  guards(): readonly Guard.Guard[]
  now?: () => Date
  /** The admin's rule, which wins over what a person or an agent chose. */
  rule?: {
    /** Why this kind may not be kept here, or nothing when it may. */
    refusal(namespace: string, kind: Memory.Kind): string | undefined
    /** The latest an entry written now may expire, in epoch milliseconds. */
    expires(now: number): number | undefined
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The one way in for memory writes, whoever makes them: a person, the agent's tool or background extraction. It runs
 * the mandatory guards, holds preferences to the allowlist and applies a key's retention. Consent, deletions and
 * revisions are checked by the store itself, in the same step as the write.
 */
export function guarded(store: MemoryStore.Store, options: Options): MemoryStore.Store {
  const now = options.now ?? (() => new Date())
  const find = (topic: string | undefined) => options.keys().find((entry) => entry.key === topic)

  const screen = async (text: string, source: Memory.Source | undefined) => {
    const outcome = await Guard.evaluate(options.guards(), {
      stage: "memory.write",
      content: text,
      runID: source?.runID ?? "memory",
      ...(source?.userID === undefined ? {} : { userID: source.userID }),
    })
    if (outcome.action === "block" || outcome.action === "trip")
      throw new MemoryStore.Refused("blocked", `Blocked by guardrail: ${outcome.findings.at(-1)?.reason}`)
    return outcome.content
  }

  /** The key a preference must satisfy; throws when the platform lists keys and this is not a value of one. */
  const admit = (topic: string | undefined, text: string) => {
    const allowed = options.keys()
    if (!allowed.length) return undefined
    const key = find(topic)
    if (!key)
      throw new MemoryStore.Refused(
        "invalid_value",
        `A preference needs one of these keys as its topic: ${allowed.map((entry) => entry.key).join(", ")}.`,
      )
    const error = Memory.valueError(key, text)
    if (error) throw new MemoryStore.Refused("invalid_value", error)
    return key
  }

  const admitted = (namespace: string, kind: Memory.Kind) => {
    const refusal = options.rule?.refusal(namespace, kind)
    if (refusal) throw new MemoryStore.Refused("blocked", refusal)
  }
  const capped = (expiresAt: string | null | undefined) => {
    const latest = options.rule?.expires(now().getTime())
    if (latest === undefined) return expiresAt
    return expiresAt && Date.parse(expiresAt) < latest ? expiresAt : new Date(latest).toISOString()
  }

  return {
    ...store,
    // Reads too: a held entry the rule no longer allows is kept, but not used.
    list: async (namespace, query) =>
      (await store.list(namespace, query)).filter((entry) => !options.rule?.refusal(namespace, entry.kind)),
    async save(namespace, raw, input = {}) {
      admitted(namespace, input.kind ?? "fact")
      // The engine has already run these guards on the arguments of an agent's save.
      const text = (input.source?.by ?? "agent") === "agent" ? raw : await screen(raw, input.source)
      const key = input.kind === "preference" ? admit(input.topic, text) : undefined
      const expiresAt =
        input.expiresAt ??
        (key?.retentionDays === undefined
          ? undefined
          : new Date(now().getTime() + key.retentionDays * DAY_MS).toISOString())
      const ends = capped(expiresAt)
      return store.save(namespace, text, { ...input, ...(ends ? { expiresAt: ends } : {}) })
    },
    async update(namespace, id, input) {
      const text = input.text === undefined ? undefined : await screen(input.text, input.source)
      const next = { ...input, ...(text === undefined ? {} : { text }) }
      const writes = next.text !== undefined || next.kind !== undefined || next.topic !== undefined
      const current = writes && next.status !== "invalid" ? await store.get(id) : undefined
      if (current?.namespace === namespace) {
        admitted(namespace, next.kind ?? current.kind)
        const ends = capped(next.expiresAt === undefined ? current.expiresAt : next.expiresAt)
        if (ends) next.expiresAt = ends
      }
      if (current?.namespace === namespace && (next.kind ?? current.kind) === "preference") {
        const topic = next.topic === undefined ? current.topic : (next.topic ?? undefined)
        // A person may still correct the wording of a preference saved before its key was required.
        const person = next.source?.by === "user" || next.source?.by === "maintainer"
        const legacy = person && current.kind === "preference" && next.topic === undefined && !find(topic)
        if (!legacy) admit(topic, next.text ?? current.text)
      }
      return store.update(namespace, id, next)
    },
  }
}
