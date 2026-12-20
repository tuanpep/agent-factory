export * as Diff from "./diff"

import type { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

export interface Difference {
  kind: "added" | "removed" | "changed"
  path: (string | number)[]
  before?: unknown
  after?: unknown
}

/** Compare a published manifest with a local one. The server-computed `version` is ignored. */
export function compare(published: ToolboxManifest.Info, local: ToolboxManifest.Info): Difference[] {
  return compareValues(strip(published), strip(local))
}

/** Compare two already-normalized manifests or any nested values. */
export function compareValues(before: unknown, after: unknown): Difference[] {
  return walk([], before, after)
}

export function format(difference: Difference): string {
  const at = formatPath(difference.path)
  if (difference.kind === "added") return `+ ${at}: ${json(difference.after)}`
  if (difference.kind === "removed") return `- ${at}: ${json(difference.before)}`
  return `~ ${at}: ${json(difference.before)} -> ${json(difference.after)}`
}

function strip(manifest: ToolboxManifest.Info) {
  const copy: Partial<ToolboxManifest.Info> = { ...manifest }
  delete copy.version
  return copy
}

function walk(at: (string | number)[], before: unknown, after: unknown): Difference[] {
  if (equal(before, after)) return []
  if (record(before) && record(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    return keys.flatMap((key): Difference[] => {
      const hadBefore = Object.hasOwn(before, key)
      const hasAfter = Object.hasOwn(after, key)
      if (!hadBefore) return [{ kind: "added", path: [...at, key], after: after[key] }]
      if (!hasAfter) return [{ kind: "removed", path: [...at, key], before: before[key] }]
      return walk([...at, key], before[key], after[key])
    })
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => index).flatMap(
      (index): Difference[] => {
        if (index >= before.length) return [{ kind: "added", path: [...at, index], after: after[index] }]
        if (index >= after.length) return [{ kind: "removed", path: [...at, index], before: before[index] }]
        return walk([...at, index], before[index], after[index])
      },
    )
  }
  return [{ kind: "changed", path: at, before, after }]
}

function equal(before: unknown, after: unknown) {
  return canonical(before) === canonical(after)
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (record(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`
  return JSON.stringify(value) ?? "undefined"
}

function formatPath(parts: (string | number)[]) {
  if (!parts.length) return "<root>"
  return parts
    .map((part, index) => {
      if (typeof part === "number") return `[${part}]`
      return index === 0 ? part : `.${part}`
    })
    .join("")
}

function json(value: unknown) {
  return JSON.stringify(value) ?? "undefined"
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
