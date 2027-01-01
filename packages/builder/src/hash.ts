export * as Hash from "./hash"

import type { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"
import type { Toolbox } from "@xone/contracts/toolbox"

/** Registry kinds that carry immutable versions and content hashes. */
export type VersionedKind = Registry.Kind
export type VersionedItem = Registry.Item

/** The content of a skill version: its description, body and attached files. */
export interface SkillSnapshot {
  description: string
  body: string
  files: Registry.SkillFile[]
  license?: string
  compatibility?: string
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

/**
 * Hash of a stored toolbox spec. An empty `composites` list is omitted so versions saved before composites keep
 * their recorded hash after `Toolbox.Spec` fills the default.
 */
export function toolboxSpec(
  spec: Toolbox.Spec | (Omit<Toolbox.Spec, "composites"> & { composites?: Toolbox.Composite[] }),
): string {
  if ((spec.composites ?? []).length === 0) {
    const { composites: _omit, ...rest } = spec
    return sha256(rest)
  }
  return sha256(spec)
}

/** One skill file's content hash, used in skill content hashes and file diffs. */
export function file(entry: Registry.SkillFile): string {
  return sha256(entry)
}

/** A skill's content hash: description, body and each file's name and content hash. */
export function skill(input: Registry.Of<"skill"> | SkillSnapshot): string {
  const snapshot: SkillSnapshot = "spec" in input ? { ...input.spec, description: input.description } : input
  return sha256({
    description: snapshot.description,
    body: snapshot.body,
    ...Registry.skillTerms(snapshot),
    files: snapshot.files
      .map((entry) => ({ name: entry.name, hash: file(entry) }))
      .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  })
}

/** A versioned registry item's content hash. */
export function item(item: Registry.Item): string {
  return item.kind === "skill" ? skill(item) : sha256(item.spec)
}

/**
 * An agent's content hash, over its spec as written without resolving part references. An empty scoring list is
 * omitted so specs stored before scoring existed keep their hash, and so is an empty list of transforms.
 */
export function agent(spec: AgentSpec.Info): string {
  const { scoring, transforms, ...rest } = spec
  return sha256({
    ...rest,
    ...(scoring && scoring.scorers.length > 0 ? { scoring } : {}),
    ...(transforms?.length ? { transforms } : {}),
  })
}
