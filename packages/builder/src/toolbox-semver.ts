export * as ToolboxSemver from "./toolbox-semver"

import type { Toolbox } from "@xone/contracts/toolbox"

/** A compiled toolbox version: the source spec plus the tool snapshots compiled from it. */
export interface Version {
  spec: Toolbox.Spec
  tools: readonly Toolbox.Snapshot[]
}

type Mode = "input" | "output"

interface Finding {
  bump: Toolbox.Bump
  reason: string
}

const BUMP_RANK: Record<Toolbox.Bump, number> = { patch: 0, minor: 1, major: 2 }
const RISK_RANK: Record<Toolbox.Risk, number> = { read: 0, write: 1, destructive: 2 }

/** Compares two compiled toolbox versions and computes the semver bump with per-change reasons. */
export function diff(before: Version, after: Version): Toolbox.Diff {
  const sourceFindings = diffSource(before.spec, after.spec)
  const beforeRisks = risksOf(before)
  const afterRisks = risksOf(after)
  const beforeOperations = operationsOf(before)
  const afterOperations = operationsOf(after)
  const beforeTools = new Map(before.tools.map((tool) => [tool.toolName, tool]))
  const afterTools = new Map(after.tools.map((tool) => [tool.toolName, tool]))
  const names = [...new Set([...beforeTools.keys(), ...afterTools.keys()])].toSorted()

  const tools: Toolbox.ToolDiff[] = []
  for (const toolName of names) {
    const left = beforeTools.get(toolName)
    const right = afterTools.get(toolName)
    if (!left && right) {
      const findings: Finding[] = [{ bump: "minor", reason: "New tool" }, ...sourceFindings]
      tools.push(toolDiff(toolName, "added", findings))
      continue
    }
    if (left && !right) {
      const findings: Finding[] = [{ bump: "major", reason: "Tool removed" }, ...sourceFindings]
      tools.push(toolDiff(toolName, "removed", findings))
      continue
    }
    if (!left || !right) continue
    const findings: Finding[] = []
    const beforeOperation = beforeOperations.get(toolName)
    const afterOperation = afterOperations.get(toolName)
    compareOperation(beforeOperation, afterOperation, findings)
    compareRisk(risksOfTool(left, toolName, beforeRisks), risksOfTool(right, toolName, afterRisks), findings)
    compareDefinitions(left.definition, right.definition, findings, !beforeOperation && !afterOperation)
    if (left.hash !== right.hash && findings.length === 0)
      findings.push({ bump: "patch", reason: "Definition changed" })
    const all = [...findings, ...sourceFindings]
    if (all.length) tools.push(toolDiff(toolName, "changed", all))
  }

  applyCompositeFindings(before, after, tools, beforeTools, afterTools)
  const findings: Finding[] = [...tools.map((tool) => ({ bump: tool.bump, reason: "" })), ...sourceFindings]
  const bump = findings.length ? highest(findings) : "patch"
  return { bump, tools }
}

function toolDiff(toolName: string, change: Toolbox.DiffChange, findings: readonly Finding[]): Toolbox.ToolDiff {
  return { toolName, change, reasons: findings.map((finding) => finding.reason), bump: highest(findings) }
}

function applyCompositeFindings(
  before: Version,
  after: Version,
  tools: Toolbox.ToolDiff[],
  beforeTools: Map<string, Toolbox.Snapshot>,
  afterTools: Map<string, Toolbox.Snapshot>,
) {
  const beforeComposites = new Map(
    (before.spec.composites ?? []).map((entry) => [`${before.spec.prefix}_${entry.name}`, entry]),
  )
  const afterComposites = new Map(
    (after.spec.composites ?? []).map((entry) => [`${after.spec.prefix}_${entry.name}`, entry]),
  )
  const names = [...new Set([...beforeComposites.keys(), ...afterComposites.keys()])]
  for (const toolName of names) {
    const left = beforeComposites.get(toolName)
    const right = afterComposites.get(toolName)
    const extra: Finding[] = []
    if (left && right) compareComposite(left, right, extra)
    const referenced = right ?? left
    if (referenced) {
      for (const step of referenced.steps) {
        const baseName = baseToolName(after.spec.sources[0] ? after : before, step.operation)
        const baseDiff = tools.find((entry) => entry.toolName === baseName)
        if (baseDiff && (beforeTools.has(baseName) || afterTools.has(baseName)))
          extra.push({
            bump: baseDiff.bump,
            reason: `Referenced operation '${step.operation}' changed`,
          })
      }
    }
    if (!extra.length) continue
    const existing = tools.find((entry) => entry.toolName === toolName)
    if (existing) {
      existing.reasons.push(...extra.map((finding) => finding.reason))
      existing.bump = highest([{ bump: existing.bump, reason: "" }, ...extra])
    } else if (left && right) tools.push(toolDiff(toolName, "changed", extra))
  }
}

function baseToolName(version: Version, operation: string): string {
  const source = version.spec.sources[0]
  if (source?.type === "native") return operation
  if (source?.type === "mcp") {
    const snapshot = version.tools.find(
      (tool) =>
        tool.definition.remoteName === operation ||
        tool.toolName === operation ||
        tool.toolName.endsWith(`_${operation}`),
    )
    return snapshot?.toolName ?? `${version.spec.prefix}_${operation}`
  }
  return `${version.spec.prefix}_${operation}`
}

function compareComposite(before: Toolbox.Composite, after: Toolbox.Composite, out: Finding[]) {
  if (before.description !== after.description) out.push({ bump: "patch", reason: "Description changed" })
  if ((before.title ?? null) !== (after.title ?? null)) out.push({ bump: "patch", reason: "Title changed" })
  if (canonical(before.examples ?? null) !== canonical(after.examples ?? null))
    out.push({ bump: "patch", reason: "Examples changed" })
  if ((before.category ?? null) !== (after.category ?? null)) out.push({ bump: "patch", reason: "Category changed" })
  if ((before.deprecated ?? false) !== (after.deprecated ?? false))
    out.push({ bump: "patch", reason: "Deprecated flag changed" })
  if (after.timeoutMs < before.timeoutMs) out.push({ bump: "major", reason: "Timeout lowered" })
  else if (after.timeoutMs > before.timeoutMs) out.push({ bump: "patch", reason: "Timeout raised" })
  if (canonical(before.steps) !== canonical(after.steps))
    out.push({ bump: "major", reason: "Steps, operations, mappings or criteria changed" })
  if (canonical(before.output ?? null) !== canonical(after.output ?? null))
    out.push({ bump: "major", reason: "Output mapping changed" })
}

function highest(findings: readonly Finding[]): Toolbox.Bump {
  return findings.reduce<Toolbox.Bump>(
    (bump, finding) => (BUMP_RANK[finding.bump] > BUMP_RANK[bump] ? finding.bump : bump),
    "patch",
  )
}

type HttpSource = Toolbox.ApiSource | Toolbox.OpenApiSource

function isHttpSource(source: Toolbox.ToolboxSourceRef | undefined): source is HttpSource {
  return source?.type === "api" || source?.type === "openapi"
}

function diffSource(before: Toolbox.Spec, after: Toolbox.Spec): Finding[] {
  const left = before.sources[0]
  const right = after.sources[0]
  if ((left?.type ?? null) !== (right?.type ?? null)) return [{ bump: "major", reason: "Source type changed" }]
  if (!isHttpSource(left) || !isHttpSource(right)) return []
  const findings: Finding[] = []
  const beforeHost = baseHost(left.baseUrl)
  const afterHost = baseHost(right.baseUrl)
  if (beforeHost !== afterHost)
    findings.push({ bump: "major", reason: `Base host changed from ${beforeHost} to ${afterHost}` })
  if (credentialsKey(left.credentials) !== credentialsKey(right.credentials))
    findings.push({ bump: "major", reason: "Authentication changed" })
  return findings
}

function baseHost(baseUrl: string): string {
  try {
    const url = new URL(baseUrl)
    return `${url.protocol}//${url.host}`
  } catch {
    return baseUrl
  }
}

function credentialsKey(credentials: readonly Toolbox.Credential[]): string {
  return credentials
    .map((credential) => canonical(credential))
    .toSorted()
    .join("\n")
}

function risksOf(version: Version): Map<string, Toolbox.Risk> {
  const risks = new Map<string, Toolbox.Risk>()
  const source = version.spec.sources[0]
  if (isHttpSource(source))
    for (const operation of source.operations) risks.set(`${version.spec.prefix}_${operation.name}`, operation.risk)
  for (const composite of version.spec.composites ?? []) {
    const ranks = composite.steps.map((step) => stepRisk(version, step.operation))
    const risk = ranks.reduce<Toolbox.Risk>(
      (highest, next) => (RISK_RANK[next] > RISK_RANK[highest] ? next : highest),
      "read",
    )
    risks.set(`${version.spec.prefix}_${composite.name}`, risk)
  }
  return risks
}

function stepRisk(version: Version, operation: string): Toolbox.Risk {
  const source = version.spec.sources[0]
  if (isHttpSource(source)) return source.operations.find((entry) => entry.name === operation)?.risk ?? "write"
  const snapshot = version.tools.find((tool) => tool.toolName === operation || tool.definition.remoteName === operation)
  return riskOfAnnotations(snapshot?.definition.annotations) ?? "write"
}

function operationsOf(version: Version): Map<string, Toolbox.HttpOperation> {
  const operations = new Map<string, Toolbox.HttpOperation>()
  const source = version.spec.sources[0]
  if (!isHttpSource(source)) return operations
  for (const operation of source.operations) operations.set(`${version.spec.prefix}_${operation.name}`, operation)
  return operations
}

function compareOperation(
  before: Toolbox.HttpOperation | undefined,
  after: Toolbox.HttpOperation | undefined,
  out: Finding[],
) {
  if (!before || !after) return
  if (canonical(before.bind ?? null) !== canonical(after.bind ?? null))
    out.push({ bump: "major", reason: "Binding changed" })
  if ((before.title ?? null) !== (after.title ?? null)) out.push({ bump: "patch", reason: "Title changed" })
  if (canonical(before.examples ?? null) !== canonical(after.examples ?? null))
    out.push({ bump: "patch", reason: "Examples changed" })
  compareOutputSelection(before.output?.select, after.output?.select, out)
  compareOutputSelection(before.response.select, after.response.select, out)
}

function compareOutputSelection(
  before: readonly string[] | undefined,
  after: readonly string[] | undefined,
  out: Finding[],
) {
  if (canonical(before ?? null) === canonical(after ?? null)) return
  if (before === undefined && after !== undefined) {
    out.push({ bump: "major", reason: "Output selection narrowed" })
    return
  }
  if (before !== undefined && after === undefined) {
    out.push({ bump: "patch", reason: "Output selection widened" })
    return
  }
  if (!before || !after) return
  const beforeSet = new Set(before)
  const afterSet = new Set(after)
  const removed = before.filter((path) => !afterSet.has(path))
  const added = after.filter((path) => !beforeSet.has(path))
  for (const path of removed) out.push({ bump: "major", reason: `Output selection lost '${path}'` })
  for (const path of added) out.push({ bump: "patch", reason: `Output selection gained '${path}'` })
  if (!removed.length && !added.length) out.push({ bump: "patch", reason: "Output selection changed" })
}

function risksOfTool(
  snapshot: Toolbox.Snapshot,
  toolName: string,
  risks: ReadonlyMap<string, Toolbox.Risk>,
): Toolbox.Risk | undefined {
  return risks.get(toolName) ?? riskOfAnnotations(snapshot.definition.annotations)
}

function riskOfAnnotations(annotations: Record<string, unknown> | undefined): Toolbox.Risk | undefined {
  if (!annotations) return undefined
  if (annotations.readOnlyHint === true) return "read"
  if (annotations.destructiveHint === true) return "destructive"
  if (annotations.readOnlyHint === false) return "write"
  return undefined
}

function compareRisk(before: Toolbox.Risk | undefined, after: Toolbox.Risk | undefined, out: Finding[]) {
  if (!before || !after || before === after) return
  if (RISK_RANK[after] > RISK_RANK[before])
    out.push({ bump: "major", reason: `Risk raised from ${before} to ${after}` })
  else out.push({ bump: "minor", reason: `Risk lowered from ${before} to ${after}` })
}

function compareDefinitions(
  before: Toolbox.Definition,
  after: Toolbox.Definition,
  out: Finding[],
  compareAnnotations = true,
) {
  const start = out.length
  if (before.name !== after.name)
    out.push({ bump: "major", reason: `Tool name changed from ${before.name} to ${after.name}` })
  if (before.description !== after.description) out.push({ bump: "patch", reason: "Description changed" })
  if (before.strict !== after.strict) out.push({ bump: "patch", reason: "Strict mode changed" })
  compareSchema(before.parameters, after.parameters, "", "input", out)
  if (before.outputSchema === undefined && after.outputSchema !== undefined)
    out.push({ bump: "minor", reason: "Output schema added" })
  else if (before.outputSchema !== undefined && after.outputSchema === undefined)
    out.push({ bump: "major", reason: "Output schema removed" })
  else if (before.outputSchema !== undefined && after.outputSchema !== undefined)
    compareSchema(before.outputSchema, after.outputSchema, "", "output", out)
  if (compareAnnotations && canonical(before.annotations) !== canonical(after.annotations))
    out.push({ bump: "patch", reason: "Annotations changed" })
  if (before.remoteName !== after.remoteName) out.push({ bump: "patch", reason: "Remote name changed" })
  const left = compareAnnotations ? before : { ...before, annotations: undefined }
  const right = compareAnnotations ? after : { ...after, annotations: undefined }
  if (out.length === start && canonical(left) !== canonical(right))
    out.push({ bump: "patch", reason: "Definition changed" })
}

function compareSchema(before: unknown, after: unknown, path: string, mode: Mode, out: Finding[]) {
  const start = out.length
  const left = schemaObject(before)
  const right = schemaObject(after)
  if (!left || !right) {
    if (canonical(before) !== canonical(after))
      out.push({ bump: mode === "input" ? "major" : "patch", reason: `${describe(mode, path)} changed` })
    return
  }

  if (left.description !== right.description && path)
    out.push({ bump: "patch", reason: `${describe(mode, path)} description changed` })

  compareTypes(left, right, path, mode, out)
  compareEnums(left, right, path, mode, out)
  compareObject(left, right, path, mode, out)
  compareItems(left, right, path, mode, out)
  compareAnyOf(left, right, path, mode, out)

  if (out.length === start && canonical(left) !== canonical(right))
    out.push({ bump: "patch", reason: `${describe(mode, path)} changed` })
}

function compareAnyOf(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  mode: Mode,
  out: Finding[],
) {
  const leftAny = nonNullBranches(before)
  const rightAny = nonNullBranches(after)
  if (!leftAny && !rightAny) return
  const left = leftAny ?? [before]
  const right = rightAny ?? [after]
  if (!left.length || !right.length) return
  if (left.length === 1 && right.length === 1) {
    compareSchema(left[0], right[0], path, mode, out)
    return
  }
  const leftKeys = new Map(left.map((branch) => [canonical(branch), branch]))
  const rightKeys = new Map(right.map((branch) => [canonical(branch), branch]))
  const removed = left.filter((branch) => !rightKeys.has(canonical(branch)))
  const added = right.filter((branch) => !leftKeys.has(canonical(branch)))
  if (removed.length === 1 && added.length === 1) {
    compareSchema(removed[0], added[0], path, mode, out)
    return
  }
  const start = out.length
  const findings: Finding[] = []
  removed.forEach(() =>
    findings.push({
      bump: mode === "input" ? "major" : "patch",
      reason: `${describe(mode, path)} removed a schema option`,
    }),
  )
  added.forEach(() => findings.push({ bump: "patch", reason: `${describe(mode, path)} added a schema option` }))
  out.push(...findings)
  if (out.length === start && canonical(left) !== canonical(right))
    out.push({ bump: "patch", reason: `${describe(mode, path)} changed` })
}

function nonNullBranches(schema: Record<string, unknown>): unknown[] | undefined {
  if (!Array.isArray(schema.anyOf)) return undefined
  return schema.anyOf.filter((option) => {
    const node = schemaObject(option)
    return !(node && isOnlyNull(node))
  })
}

function isOnlyNull(schema: Record<string, unknown>): boolean {
  if (schema.type === "null") return true
  return Array.isArray(schema.type) && schema.type.length > 0 && schema.type.every((type) => type === "null")
}

function compareTypes(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  mode: Mode,
  out: Finding[],
) {
  const rawBefore = typesOf(before)
  const rawAfter = typesOf(after)
  const left = mode === "input" ? withoutNull(rawBefore) : rawBefore
  const right = mode === "input" ? withoutNull(rawAfter) : rawAfter
  if (sameSet(left, right)) return
  if (!left.size && right.size) {
    out.push({ bump: "major", reason: `${describe(mode, path)} narrowed to ${list(right)}` })
    return
  }
  if (left.size && !right.size) {
    out.push({ bump: "patch", reason: `${describe(mode, path)} widened to any type` })
    return
  }
  if (covers(right, left)) {
    out.push({ bump: "patch", reason: `${describe(mode, path)} type widened from ${list(left)} to ${list(right)}` })
    return
  }
  out.push({ bump: "major", reason: `${describe(mode, path)} type narrowed from ${list(left)} to ${list(right)}` })
}

function compareEnums(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  mode: Mode,
  out: Finding[],
) {
  const left = enumValues(before)
  const right = enumValues(after)
  if (!left && !right) return
  if (!left && right) {
    out.push({
      bump: "major",
      reason: `${describe(mode, path)} restricted to ${right.map((entry) => entry.label).join(", ")}`,
    })
    return
  }
  if (left && !right) {
    out.push({ bump: "patch", reason: `${describe(mode, path)} allowed values were removed` })
    return
  }
  if (!left || !right) return
  const leftKeys = new Set(left.map((entry) => entry.key))
  const rightKeys = new Set(right.map((entry) => entry.key))
  for (const entry of left)
    if (!rightKeys.has(entry.key))
      out.push({ bump: "major", reason: `${describe(mode, path)} lost enum value '${entry.label}'` })
  for (const entry of right)
    if (!leftKeys.has(entry.key))
      out.push({ bump: "minor", reason: `${describe(mode, path)} gained enum value '${entry.label}'` })
}

function compareObject(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  mode: Mode,
  out: Finding[],
) {
  const beforeProperties = propertiesOf(before)
  const afterProperties = propertiesOf(after)
  if (!beforeProperties && !afterProperties) return
  const left = beforeProperties ?? {}
  const right = afterProperties ?? {}
  const leftRequired = requiredOf(before)
  const rightRequired = requiredOf(after)
  const names = [...new Set([...Object.keys(left), ...Object.keys(right)])].toSorted()

  for (const name of names) {
    const child = path ? `${path}.${name}` : name
    const inLeft = name in left
    const inRight = name in right
    if (!inLeft && inRight) {
      if (mode === "output") out.push({ bump: "minor", reason: `Output field '${child}' added` })
      else if (isOptional(right[name], after, rightRequired, name))
        out.push({ bump: "minor", reason: `New optional parameter '${child}'` })
      else out.push({ bump: "major", reason: `New required parameter '${child}'` })
      continue
    }
    if (inLeft && !inRight) {
      if (mode === "output") out.push({ bump: "major", reason: `Output field '${child}' removed` })
      else out.push({ bump: "major", reason: `Parameter '${child}' removed` })
      continue
    }
    if (inLeft && inRight) {
      if (mode === "input") {
        const wasOptional = isOptional(left[name], before, leftRequired, name)
        const isNowOptional = isOptional(right[name], after, rightRequired, name)
        if (!wasOptional && isNowOptional) out.push({ bump: "patch", reason: `Parameter '${child}' became optional` })
        else if (wasOptional && !isNowOptional)
          out.push({ bump: "major", reason: `Parameter '${child}' became required` })
      }
      compareSchema(left[name], right[name], child, mode, out)
    }
  }

  const beforeAllows = before.additionalProperties !== false
  const afterAllows = after.additionalProperties !== false
  if (beforeAllows !== afterAllows) {
    if (beforeAllows) out.push({ bump: "major", reason: `${describe(mode, path)} disallowed extra properties` })
    else out.push({ bump: "patch", reason: `${describe(mode, path)} allowed extra properties` })
  }
}

function compareItems(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  mode: Mode,
  out: Finding[],
) {
  const left = before.items
  const right = after.items
  if (left === undefined && right === undefined) return
  const child = path ? `${path}[]` : "items"
  if (left === undefined && right !== undefined) {
    out.push({ bump: "major", reason: `${describe(mode, child)} narrowed` })
    return
  }
  if (left !== undefined && right === undefined) {
    out.push({ bump: "patch", reason: `${describe(mode, child)} widened` })
    return
  }
  compareSchema(left, right, child, mode, out)
}

function isOptional(
  value: unknown,
  parent: Record<string, unknown>,
  required: ReadonlySet<string>,
  name: string,
): boolean {
  const properties = propertiesOf(parent)
  const strict =
    properties !== undefined &&
    parent.additionalProperties === false &&
    Object.keys(properties).every((key) => required.has(key))
  return strict ? acceptsNull(value) : !required.has(name)
}

function acceptsNull(value: unknown): boolean {
  const schema = schemaObject(value)
  if (!schema) return false
  if (schema.type === "null") return true
  if (Array.isArray(schema.type) && schema.type.includes("null")) return true
  if (Array.isArray(schema.anyOf) && schema.anyOf.some(acceptsNull)) return true
  return schema.nullable === true
}

function typesOf(schema: Record<string, unknown>): Set<string> {
  const types = new Set<string>()
  if (typeof schema.type === "string") types.add(schema.type)
  else if (Array.isArray(schema.type)) for (const value of schema.type) if (typeof value === "string") types.add(value)
  if (Array.isArray(schema.anyOf))
    for (const option of schema.anyOf) {
      const node = schemaObject(option)
      if (node) for (const value of typesOf(node)) types.add(value)
    }
  return types
}

function withoutNull(types: ReadonlySet<string>): Set<string> {
  return new Set([...types].filter((type) => type !== "null"))
}

function covers(types: ReadonlySet<string>, subset: ReadonlySet<string>): boolean {
  return [...subset].every((needed) =>
    [...types].some((type) => type === needed || (type === "number" && needed === "integer")),
  )
}

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value))
}

function list(types: ReadonlySet<string>): string {
  return [...types].toSorted().join(" or ") || "any"
}

function enumValues(schema: Record<string, unknown>): Array<{ key: string; label: string }> | undefined {
  const raw = Array.isArray(schema.enum) ? schema.enum : "const" in schema ? [schema.const] : undefined
  if (!raw) return undefined
  return raw.map((value) => ({ key: canonical(value), label: display(value) }))
}

function display(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value))
}

function propertiesOf(schema: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties)) return undefined
  return schema.properties as Record<string, unknown>
}

function requiredOf(schema: Record<string, unknown>): Set<string> {
  if (!Array.isArray(schema.required)) return new Set()
  return new Set(schema.required.filter((name): name is string => typeof name === "string"))
}

function schemaObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function describe(mode: Mode, path: string): string {
  if (mode === "output") return path ? `Output field '${path}'` : "Output schema"
  return path ? `Parameter '${path}'` : "Parameters"
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined"
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
  return `{${entries.join(",")}}`
}
