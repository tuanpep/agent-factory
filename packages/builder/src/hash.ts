export * as Hash from "./hash"

import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Registry } from "@xone/contracts/registry"

/** Registry kinds that carry immutable versions and content hashes; MCP servers never do. */
export type VersionedKind = Exclude<Registry.Kind, "mcp">
export type VersionedItem = Registry.Of<VersionedKind>

/** The content of a skill version: its description, body and attached files. */
export interface SkillSnapshot {
  description: string
  body: string
  files: Registry.SkillFile[]
}

/** Canonical JSON: object keys sorted, so equal values always hash the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined"
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
  return `{${entries.join(",")}}`
}

export function sha256(value: unknown): string {
  return new Bun.CryptoHasher("sha256").update(typeof value === "string" ? value : canonical(value)).digest("hex")
}

/** One skill file's content hash, used in skill content hashes and file diffs. */
export function file(entry: Registry.SkillFile): string {
  return sha256(entry)
}

/** A skill's content hash: description, body and each file's name and content hash. */
export function skill(input: Registry.Of<"skill"> | SkillSnapshot): string {
  const snapshot: SkillSnapshot =
    "spec" in input ? { description: input.description, body: input.spec.body, files: input.spec.files } : input
  return sha256({
    description: snapshot.description,
    body: snapshot.body,
    files: snapshot.files
      .map((entry) => ({ name: entry.name, hash: file(entry) }))
      .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  })
}

/** A versioned registry item's content hash. MCP items are refused because they are never versioned. */
export function item(item: Registry.Item): string {
  if (item.kind === "mcp") throw new Error("MCP items are not versioned or hashed")
  return item.kind === "skill" ? skill(item) : sha256(item.spec)
}

/**
 * An agent's content hash, over its spec as written without resolving part references. An empty scoring list is
 * omitted so specs stored before scoring existed keep their hash.
 */
export function agent(spec: AgentSpec.Info): string {
  const { scoring, ...rest } = spec
  return sha256(scoring && scoring.scorers.length > 0 ? spec : rest)
}
