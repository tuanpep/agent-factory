export * as Revision from "./revision"

import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Registry } from "@xone/contracts/registry"

import { Hash } from "./hash"

/** A stored configuration value and the optimistic revision it was read at. */
export interface Entry<T> {
  value: T
  revision: number
}

/** Thrown by a configuration store when a compare-and-swap update loses to another writer. */
export class ConflictError extends Error {
  override name = "ConfigConflict"
  constructor(
    message: string,
    /** The latest stored entry, or undefined when the row is gone. */
    readonly current?: Entry<unknown>,
  ) {
    super(message)
  }
}

/**
 * Field-level differences between two snapshots of a versioned registry item. Skill snapshots report their files
 * separately by name and content hash and omit them from `fields`. MCP items are refused because they are not versioned.
 */
export function diffItem(kind: Registry.Kind, before: unknown, after: unknown): Registry.Diff {
  if (kind === "mcp") throw new Error("MCP items are not versioned or diffed")
  if (kind === "skill") {
    return {
      fields: diffFields(withoutFiles(before), withoutFiles(after)),
      files: diffFiles(skillFiles(before), skillFiles(after)),
    }
  }
  return { fields: diffFields(before, after), files: [] }
}

/** Field-level differences between two agent specs as written; agents carry no skill files. */
export function diffAgent(before: AgentSpec.Info, after: AgentSpec.Info): Registry.Diff {
  return { fields: diffFields(before, after), files: [] }
}

/** Leaf-level differences between two specs, at dotted/bracketed paths such as `body` or `tools[0].mcp`. */
export function diffFields(before: unknown, after: unknown): Registry.FieldChange[] {
  const left = flatten(before)
  const right = flatten(after)
  return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((path) => {
    if (left.has(path) && right.has(path) && Hash.canonical(left.get(path)) === Hash.canonical(right.get(path)))
      return []
    return [{ path, before: left.get(path), after: right.get(path) }]
  })
}

/** Skill file changes between two versions, by name and content hash. */
export function diffFiles(
  before: readonly Registry.SkillFile[],
  after: readonly Registry.SkillFile[],
): Registry.FileChange[] {
  const left = new Map(before.map((entry) => [entry.name, Hash.file(entry)]))
  const right = new Map(after.map((entry) => [entry.name, Hash.file(entry)]))
  return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((name) => {
    const first = left.get(name) ?? null
    const second = right.get(name) ?? null
    return first === second ? [] : [{ name, before: first, after: second }]
  })
}

function withoutFiles(spec: unknown): unknown {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) return spec
  return Object.fromEntries(Object.entries(spec).filter(([key]) => key !== "files"))
}

function skillFiles(spec: unknown): Registry.SkillFile[] {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) return []
  const files = (spec as { files?: unknown }).files
  return Array.isArray(files) ? (files as Registry.SkillFile[]) : []
}

function flatten(value: unknown, prefix = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(value)) {
    if (value.length === 0) out.set(prefix || "(root)", [])
    value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, out))
    return out
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) out.set(prefix || "(root)", {})
    entries.forEach(([key, item]) => flatten(item, prefix ? `${prefix}.${key}` : key, out))
    return out
  }
  out.set(prefix || "(root)", value)
  return out
}
