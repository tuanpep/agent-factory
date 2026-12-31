export * as ToolboxLint from "./toolbox-lint"

import type { Toolbox } from "@xone/contracts/toolbox"

/** Model providers cap function names at 64 characters. */
export const MAX_TOOL_NAME_LENGTH = 64
/** Above this many exposed tools, choosing a tool gets harder; prefer selecting fewer or `discover: true`. */
export const MAX_AGENT_TOOLS = 20

type Path = Toolbox.LintFinding["path"]
type Finding = Toolbox.LintFinding

const URL_TOKENS = new Set(["url", "urls", "uri", "uris", "href", "endpoint", "endpoints", "webhook", "webhooks"])
const HEADER_TOKENS = new Set(["header", "headers", "authorization", "cookie", "cookies"])

/**
 * Lints every API operation of a toolbox spec for model-facing quality. Errors mean the definition should be fixed;
 * warnings never block.
 */
export function lintSpec(spec: Toolbox.Spec): Finding[] {
  const findings: Finding[] = []
  spec.sources.forEach((source, sourceIndex) => {
    if (source.type !== "api") return
    source.operations.forEach((operation, operationIndex) => {
      findings.push(...lintOperation(operation, spec.prefix, ["sources", sourceIndex, "operations", operationIndex]))
    })
  })
  ;(spec.composites ?? []).forEach((composite, index) => {
    findings.push(...lintComposite(composite, spec.prefix, ["composites", index]))
  })
  return findings
}

/** Alias of `lintSpec` for callers that name the whole toolbox. */
export function lint(spec: Toolbox.Spec): Finding[] {
  return lintSpec(spec)
}

/** Lints one model-facing tool definition: its name, description and parameter schema. */
export function lintDefinition(tool: Pick<Toolbox.Definition, "name" | "description" | "parameters">): Finding[] {
  return [
    ...descriptionFindings(tool.description, [tool.name], ["description"]),
    ...nameLengthFindings(tool.name, ["name"]),
    ...parameterFindings(tool.parameters, ["parameters"]),
  ]
}

/** Warns when an agent exposes more tools than the model can choose between reliably. */
export function lintAgentTools(tools: number | readonly unknown[]): Finding[] {
  const count = typeof tools === "number" ? tools : tools.length
  if (count <= MAX_AGENT_TOOLS) return []
  return [
    {
      severity: "warning",
      path: ["tools"],
      message: `This agent exposes ${count} tools; more than ${MAX_AGENT_TOOLS} can make it harder for the model to choose. Select fewer tools or enable discover.`,
    },
  ]
}

/** True when a lint result contains an error; only errors block saving or publishing. */
export function blocks(findings: readonly Finding[]): boolean {
  return findings.some((finding) => finding.severity === "error")
}

function lintOperation(operation: Toolbox.HttpOperation, prefix: string, at: Path): Finding[] {
  const toolName = `${prefix}_${operation.name}`
  return [
    ...descriptionFindings(operation.description, [operation.name, toolName], [...at, "description"]),
    ...nameLengthFindings(toolName, [...at, "name"]),
    ...parameterFindings(operation.parameters, [...at, "parameters"]),
  ]
}

function lintComposite(composite: Toolbox.Composite, prefix: string, at: Path): Finding[] {
  const toolName = `${prefix}_${composite.name}`
  const findings: Finding[] = [
    ...descriptionFindings(composite.description, [composite.name, toolName], [...at, "description"]),
    ...nameLengthFindings(toolName, [...at, "name"]),
    ...parameterFindings(composite.parameters, [...at, "parameters"]),
  ]
  if (composite.steps.length === 1)
    findings.push({
      severity: "warning",
      path: [...at, "steps"],
      message: "A one-step composite adds a second name for the same operation; expose the operation directly.",
    })
  if (composite.steps.length > 10)
    findings.push({
      severity: "warning",
      path: [...at, "steps"],
      message: `This composite has ${composite.steps.length} steps; keep sequences short so a failed step is easy to recover.`,
    })
  return findings
}

function descriptionFindings(description: unknown, names: string[], path: Path): Finding[] {
  if (typeof description !== "string" || !description.trim())
    return [failure(path, "Add a description so the model knows what this tool does and when to use it.")]
  const normalized = normalizeText(description)
  if (!normalized || names.some((name) => normalizeText(name) === normalized))
    return [failure(path, "Describe what the tool does instead of repeating its name.")]
  return []
}

function nameLengthFindings(name: string, path: Path): Finding[] {
  if (name.length <= MAX_TOOL_NAME_LENGTH) return []
  return [failure(path, `Tool name '${name}' is ${name.length} characters; use at most ${MAX_TOOL_NAME_LENGTH}.`)]
}

function parameterFindings(parameters: unknown, at: Path): Finding[] {
  if (!isObject(parameters)) return [failure(at, "Parameters must be a strict object schema with type object.")]
  const findings = isObjectSchema(parameters) ? [] : [failure([...at, "type"], "Parameters must be an object schema.")]
  findings.push(...schemaFindings(parameters, at))
  return findings
}

function schemaFindings(schema: Record<string, unknown>, path: Path): Finding[] {
  const findings: Finding[] = []
  if (isObjectSchema(schema)) {
    if (schema.additionalProperties !== false)
      findings.push(failure([...path, "additionalProperties"], "Object schemas must set additionalProperties: false."))
    if (isObject(schema.properties)) {
      for (const [name, rawChild] of Object.entries(schema.properties)) {
        const childPath: Path = [...path, "properties", name]
        const child = isObject(rawChild) ? rawChild : undefined
        findings.push(...freeFormFindings(name, childPath))
        if (!child || typeof child.description !== "string" || !child.description.trim())
          findings.push(
            failure([...childPath, "description"], `Describe parameter '${name}' so the model knows what to send.`),
          )
        if (child) findings.push(...schemaFindings(child, childPath))
      }
    }
  }
  if (Array.isArray(schema.anyOf)) {
    schema.anyOf.forEach((option, index) => {
      if (isObject(option)) findings.push(...schemaFindings(option, [...path, "anyOf", index]))
    })
  }
  if (isObject(schema.items)) findings.push(...schemaFindings(schema.items, [...path, "items"]))
  return findings
}

function freeFormFindings(name: string, path: Path): Finding[] {
  const tokens = tokensOf(name)
  if (tokens.some((token) => URL_TOKENS.has(token)))
    return [
      failure(
        path,
        `Parameter '${name}' looks like a free-form URL parameter; keep URLs fixed in the operation definition.`,
      ),
    ]
  if (tokens.some((token) => HEADER_TOKENS.has(token)))
    return [
      failure(
        path,
        `Parameter '${name}' looks like a free-form header parameter; bind headers through a credential or fixed definition.`,
      ),
    ]
  return []
}

function isObjectSchema(schema: Record<string, unknown>): boolean {
  const type = schema.type
  if (type === "object") return true
  if (Array.isArray(type) && type.includes("object")) return true
  return type === undefined && schema.properties !== undefined
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "")
}

function tokensOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((token) => token.toLowerCase())
}

function failure(path: Path, message: string): Finding {
  return { severity: "error", path, message }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
