export * as ToolboxChanges from "./toolbox-changes"

import type { Toolbox } from "@xone/contracts/toolbox"

type Path = Toolbox.FieldError["path"]

export interface MergeResult {
  spec: Toolbox.Spec
  conflicts: Toolbox.FieldError[]
}

/**
 * Three-way merge of a change request's spec onto the latest published spec: `base` is the version the change
 * request started from, `ours` is the change request and `theirs` is the latest published version. Non-conflicting
 * fields are merged; fields both sides changed become `FieldError`s at their path, keeping the change request's value.
 */
export function merge(base: Toolbox.Spec, ours: Toolbox.Spec, theirs: Toolbox.Spec): MergeResult {
  const conflicts: Toolbox.FieldError[] = []
  const spec = mergeValue(base, ours, theirs, [], conflicts) as Toolbox.Spec
  return { spec, conflicts }
}

const TEXT_CONFLICT = "Changed in both the change request and the published version"
const DELETED_HERE_CONFLICT = "Deleted in the change request and changed in the published version"
const DELETED_THERE_CONFLICT = "Changed in the change request and deleted in the published version"
const ARRAY_CONFLICT = "Changed differently in the change request and the published version"

function mergeValue(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  path: Path,
  conflicts: Toolbox.FieldError[],
): unknown {
  if (same(base, ours)) return theirs
  if (same(base, theirs)) return ours
  if (same(ours, theirs)) return ours
  if (isRecord(base) && isRecord(ours) && isRecord(theirs)) return mergeObjects(base, ours, theirs, path, conflicts)
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs))
    return mergeArrays(base, ours, theirs, path, conflicts)
  conflicts.push({ path, message: TEXT_CONFLICT })
  return ours
}

function mergeObjects(
  base: Record<string, unknown>,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>,
  path: Path,
  conflicts: Toolbox.FieldError[],
): Record<string, unknown> {
  const keys = new Set([...Object.keys(base), ...Object.keys(theirs), ...Object.keys(ours)])
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    const b = base[key]
    const o = ours[key]
    const t = theirs[key]
    if (b === undefined && o === undefined && t === undefined) continue
    const value = mergeValue(b, o, t, [...path, key], conflicts)
    if (value !== undefined) result[key] = value
  }
  return result
}

function mergeArrays(
  base: unknown[],
  ours: unknown[],
  theirs: unknown[],
  path: Path,
  conflicts: Toolbox.FieldError[],
): unknown[] {
  const key = arrayKey(base, ours, theirs)
  if (!key) {
    conflicts.push({ path, message: ARRAY_CONFLICT })
    return [...ours]
  }
  const baseMap = byKey(base, key)
  const oursMap = byKey(ours, key)
  const theirsMap = byKey(theirs, key)
  const order = [...theirsMap.keys(), ...[...oursMap.keys()].filter((entry) => !theirsMap.has(entry))]
  const result: unknown[] = []
  for (const entry of order) {
    const index = result.length
    const b = baseMap.has(entry) ? baseMap.get(entry) : undefined
    const o = oursMap.has(entry) ? oursMap.get(entry) : undefined
    const t = theirsMap.has(entry) ? theirsMap.get(entry) : undefined
    if (b !== undefined && o === undefined && t !== undefined) {
      if (same(b, t)) continue
      conflicts.push({ path: [...path, index], message: DELETED_HERE_CONFLICT })
      continue
    }
    if (b !== undefined && o !== undefined && t === undefined) {
      if (same(b, o)) continue
      conflicts.push({ path: [...path, index], message: DELETED_THERE_CONFLICT })
      result.push(o)
      continue
    }
    if (b === undefined && o !== undefined && t !== undefined && !same(o, t)) {
      conflicts.push({
        path: [...path, index],
        message: "Added differently in the change request and the published version",
      })
      result.push(o)
      continue
    }
    const value = mergeValue(b, o, t, [...path, index], conflicts)
    if (value !== undefined) result.push(value)
  }
  return result
}

/** Keyed array elements share one unique string identity field (operation name, source id) across all sides. */
function arrayKey(base: unknown[], ours: unknown[], theirs: unknown[]): string | undefined {
  const arrays = [base, ours, theirs]
  for (const field of ["id", "name", "operation"]) {
    const keyed = arrays.every((items) => {
      if (!items.every((item) => isRecord(item) && typeof item[field] === "string")) return false
      const keys = items.map((item) => (item as Record<string, unknown>)[field] as string)
      return new Set(keys).size === keys.length
    })
    if (keyed) return field
  }
  return undefined
}

function byKey(items: unknown[], key: string): Map<string, unknown> {
  return new Map(items.map((item) => [(item as Record<string, unknown>)[key] as string, item]))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => same(item, right[index]))
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined)
    const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined)
    if (leftKeys.length !== rightKeys.length) return false
    return leftKeys.every((key) => same(left[key], right[key]))
  }
  return false
}
