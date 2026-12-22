export * as ToolboxOpenApi from "./toolbox-openapi"

import type { OpenApi } from "@xone/contracts/openapi"
import { Toolbox } from "@xone/contracts/toolbox"
import { HttpOperation } from "@xone/tools/http-operation"

import { FileStore } from "./file-store"

const SUPPORTED_METHODS = new Set(["get", "post", "put", "patch", "delete"])
const UNSUPPORTED_METHODS = ["head", "options", "trace"] as const
const BODY_METHODS = new Set(["POST", "PUT", "PATCH"])
const SCHEMA_TYPES = new Set(["string", "number", "integer", "boolean", "null", "array", "object"])
const SCHEMA_KEYWORDS = new Set([
  "type",
  "description",
  "enum",
  "anyOf",
  "properties",
  "required",
  "additionalProperties",
  "items",
])
const SCHEMA_HINTS = new Set([
  "$ref",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "enum",
  "anyOf",
  "oneOf",
  "items",
  "allOf",
])

type Path = (string | number)[]
type Warn = (path: Path, message: string) => void
type SchemaContext = {
  root: unknown
  refs: Set<string>
  warn: Warn
  fail: Warn
}

/** Parses an OpenAPI 3.x JSON document into toolbox candidates plus compatibility warnings. */
export function importDocument(
  document: unknown,
):
  | { info: OpenApi.DocumentInfo; operations: OpenApi.Candidate[]; warnings: Toolbox.FieldError[] }
  | { errors: Toolbox.FieldError[] } {
  if (!isObject(document)) return failed(["document"], "Enter an OpenAPI 3.x JSON object.")
  if (typeof document.openapi !== "string" || !document.openapi.startsWith("3."))
    return failed(["document"], "Only OpenAPI 3.x JSON documents are supported.")
  if (!isObject(document.paths)) return failed(["document"], "The OpenAPI document needs a paths object.")
  const warnings: Toolbox.FieldError[] = []
  const info = documentInfo(document, warnings)
  const usedNames = new Set<string>()
  const operations: OpenApi.Candidate[] = []
  for (const [path, rawPathItem] of Object.entries(document.paths)) {
    const pathItem = isObject(rawPathItem) ? rawPathItem : {}
    const pathParameters = Array.isArray(pathItem.parameters) ? pathItem.parameters : []
    for (const method of Object.keys(pathItem)) {
      const lower = method.toLowerCase()
      if (!SUPPORTED_METHODS.has(lower) && !(UNSUPPORTED_METHODS as readonly string[]).includes(lower)) continue
      const rawOperation = pathItem[method]
      const operation = isObject(rawOperation) ? rawOperation : {}
      const METHOD = lower.toUpperCase()
      const itemWarnings: Toolbox.FieldError[] = []
      const warn: Warn = (at, message) => void itemWarnings.push({ path: at, message })
      const name = suggestedName(operation.operationId, METHOD, path, usedNames, warn)
      const description = describe(operation, METHOD, path)
      const categoryResult = categoryOf(operation.tags)
      if (categoryResult.warning) warn(["tags"], categoryResult.warning)
      if (UNSUPPORTED_METHODS.includes(lower as (typeof UNSUPPORTED_METHODS)[number])) {
        itemWarnings.push({
          path: [lower],
          message: `HTTP method ${METHOD} is not supported; only GET, POST, PUT, PATCH and DELETE are supported.`,
        })
        operations.push({
          key: `${METHOD} ${path}`,
          name,
          description,
          method: METHOD,
          path,
          risk: riskOf(METHOD),
          category: categoryResult.category,
          compatible: false,
          warnings: itemWarnings,
          operation: null,
        })
        continue
      }
      operations.push(
        candidate(document, {
          path,
          pathParameters,
          method: METHOD,
          operation,
          name,
          description,
          risk: riskOf(METHOD),
          category: categoryResult.category,
          itemWarnings,
          warn,
        }),
      )
    }
  }
  return { info, operations, warnings }
}

function candidate(
  root: unknown,
  input: {
    path: string
    pathParameters: unknown[]
    method: string
    operation: Record<string, unknown>
    name: string
    description: string
    risk: Toolbox.Risk
    category: string | null
    itemWarnings: Toolbox.FieldError[]
    warn: Warn
  },
): OpenApi.Candidate {
  const { path, pathParameters, method, operation, name, description, risk, category, itemWarnings, warn } = input
  let blocked = false
  const fail: Warn = (at, message) => {
    blocked = true
    itemWarnings.push({ path: at, message })
  }
  const ctx: SchemaContext = { root, refs: new Set(), warn, fail }
  const properties: Record<string, unknown> = {}
  const required = new Set<string>()
  const declaredPath = new Set<string>()

  const addParameter = (resolved: Record<string, unknown>, at: Path) => {
    const rawName = resolved.name
    const where = resolved.in
    if (typeof rawName !== "string" || !rawName.trim() || typeof where !== "string") {
      fail(at, "Parameter is missing a name or location.")
      return
    }
    if (where === "header") {
      warn([...at, "in"], "Header parameters are not supported; use a credential binding.")
      if (resolved.required === true) blocked = true
      return
    }
    if (where === "cookie") {
      warn([...at, "in"], "Cookie parameters are not supported.")
      if (resolved.required === true) blocked = true
      return
    }
    if (where !== "path" && where !== "query") {
      fail([...at, "in"], `Unsupported parameter location '${where}'.`)
      return
    }
    if (where === "query" && BODY_METHODS.has(method)) {
      fail([...at, "in"], "Query parameters on POST/PUT/PATCH requests are sent in the JSON body by this executor.")
      return
    }
    let schema: Record<string, unknown> | undefined
    if (resolved.schema === undefined) {
      warn([...at, "schema"], `Parameter '${rawName}' has no schema; assumed a string.`)
      schema = { type: "string" }
    } else {
      schema = normalizeSchema(resolved.schema, [...at, "schema"], ctx)
      if (!schema) return
    }
    if (rawName in properties) {
      fail([...at, "name"], `Parameter '${rawName}' is defined more than once.`)
      return
    }
    properties[rawName] = schema
    if (where === "path") {
      declaredPath.add(rawName)
      required.add(rawName)
    } else if (resolved.required === true) required.add(rawName)
  }

  const collected: { resolved: Record<string, unknown>; at: Path }[] = []
  const collectedByKey = new Map<string, number>()
  const collect = (raw: unknown, at: Path) => {
    const resolved = deref(raw, at, ctx)
    if (!resolved) return
    const parameterName = resolved.name
    const location = resolved.in
    if (typeof parameterName === "string" && typeof location === "string") {
      const key = `${location}:${parameterName}`
      const existing = collectedByKey.get(key)
      if (existing !== undefined) {
        collected[existing] = { resolved, at }
        return
      }
      collectedByKey.set(key, collected.length)
    }
    collected.push({ resolved, at })
  }
  pathParameters.forEach((parameter, index) => collect(parameter, ["pathParameters", index]))
  if (Array.isArray(operation.parameters))
    operation.parameters.forEach((parameter, index) => collect(parameter, ["parameters", index]))
  else if (operation.parameters !== undefined) fail(["parameters"], "parameters must be an array.")
  collected.forEach(({ resolved, at }) => addParameter(resolved, at))

  for (const match of path.matchAll(/\{([^{}]+)\}/g)) {
    const placeholder = match[1]!
    if (declaredPath.has(placeholder)) continue
    warn(["path"], `Path placeholder '{${placeholder}}' has no declared parameter; assumed a required string.`)
    if (placeholder in properties) {
      fail(["path"], `Path placeholder '{${placeholder}}' collides with another parameter.`)
      continue
    }
    properties[placeholder] = { type: "string" }
    required.add(placeholder)
  }

  const rawBody = operation.requestBody
  if (rawBody !== undefined) {
    if (method === "DELETE") fail(["requestBody"], "DELETE requests cannot have a request body.")
    else if (!BODY_METHODS.has(method)) warn(["requestBody"], `Request bodies are ignored for ${method} requests.`)
    else {
      const body = deref(rawBody, ["requestBody"], ctx)
      if (body) {
        const content = isObject(body.content) ? body.content : undefined
        const jsonKey = content
          ? Object.keys(content).find((key) => key === "application/json" || key.startsWith("application/json"))
          : undefined
        if (!content || !jsonKey) {
          fail(["requestBody", "content"], "Only application/json request bodies are supported.")
        } else {
          const media = isObject(content[jsonKey]) ? (content[jsonKey] as Record<string, unknown>) : {}
          let bodySchema: Record<string, unknown> | undefined
          if (media.schema === undefined)
            bodySchema = { type: "object", properties: {}, required: [], additionalProperties: false }
          else bodySchema = normalizeSchema(media.schema, ["requestBody", "content", jsonKey, "schema"], ctx)
          if (bodySchema) {
            if (bodySchema.type !== "object" || Array.isArray(bodySchema.type) || bodySchema.anyOf !== undefined)
              fail(["requestBody"], "Request body schema must be an object for this executor.")
            else if (!isObject(bodySchema.properties))
              fail(["requestBody"], "Request body schema properties must be an object.")
            else {
              for (const [propertyName, propertySchema] of Object.entries(bodySchema.properties)) {
                if (propertyName in properties) {
                  fail(
                    ["requestBody", "content", jsonKey, "schema", "properties", propertyName],
                    `Body property '${propertyName}' collides with another parameter.`,
                  )
                  continue
                }
                properties[propertyName] = propertySchema
              }
              for (const nameValue of Array.isArray(bodySchema.required) ? bodySchema.required : []) {
                if (typeof nameValue === "string") required.add(nameValue)
              }
            }
          }
        }
      }
    }
  }

  let operationResult: Toolbox.HttpOperation | null = null
  if (!blocked) {
    const draft = {
      name,
      description,
      method,
      path,
      parameters: {
        type: "object",
        additionalProperties: false,
        properties,
        required: [...required],
      },
      fixed: { query: {} },
      response: {},
      risk,
      ...(category ? { category } : {}),
    }
    const parsed = Toolbox.HttpOperation.safeParse(draft)
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        itemWarnings.push({
          path: ["operation", ...issue.path.map((part) => String(part))],
          message: issue.message,
        })
      blocked = true
    } else {
      const tempSpec = Toolbox.Spec.parse({
        name: "import",
        prefix: "import",
        sources: [{ type: "api", baseUrl: "https://example.com", operations: [parsed.data] }],
      })
      const errors = HttpOperation.validateSpec(tempSpec)
      if (errors.length) {
        for (const error of errors) itemWarnings.push({ path: ["operation", ...error.path], message: error.message })
        blocked = true
      } else operationResult = parsed.data
    }
  }
  return {
    key: `${method} ${path}`,
    name,
    description,
    method,
    path,
    risk,
    category,
    compatible: !blocked,
    warnings: itemWarnings,
    operation: blocked ? null : operationResult,
  }
}

function documentInfo(document: Record<string, unknown>, warnings: Toolbox.FieldError[]): OpenApi.DocumentInfo {
  const rawInfo = isObject(document.info) ? document.info : {}
  const title = typeof rawInfo.title === "string" && rawInfo.title.trim() ? rawInfo.title : "OpenAPI"
  const version = typeof rawInfo.version === "string" ? rawInfo.version : ""
  let baseUrl: string | null = null
  const servers = Array.isArray(document.servers) ? document.servers : []
  if (!servers.length) {
    warnings.push({ path: ["servers"], message: "The document declares no servers, so no base URL was suggested." })
  } else {
    if (servers.length > 1)
      warnings.push({ path: ["servers"], message: "Only the first server URL was used as the base URL." })
    const server = servers[0]
    const variables = isObject(server) && isObject(server.variables) ? server.variables : {}
    if (!isObject(server) || typeof server.url !== "string" || !server.url.trim()) {
      warnings.push({ path: ["servers", 0, "url"], message: "The first server has no URL." })
    } else {
      const url = server.url.replace(/\{([^{}]+)\}/g, (whole, name: string) => {
        const variable = isObject(variables[name]) ? variables[name] : undefined
        const value = variable?.default
        return typeof value === "string" || typeof value === "number" ? String(value) : whole
      })
      const problem = baseUrlProblem(url)
      if (problem) warnings.push({ path: ["servers", 0, "url"], message: problem })
      else baseUrl = url
    }
  }
  return { title, version, baseUrl }
}

function baseUrlProblem(url: string): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return "The suggested base URL is not an absolute URL; set the destination base URL manually."
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    return "The suggested base URL must use http or https."
  if (parsed.username || parsed.password) return "The suggested base URL cannot contain credentials."
  if (parsed.search || parsed.hash) return "The suggested base URL cannot contain a query or fragment."
  if (parsed.pathname.split("/").some((segment) => segment === "." || segment === ".."))
    return "The suggested base URL cannot contain . or .. segments."
  return undefined
}

function deref(raw: unknown, path: Path, ctx: SchemaContext): Record<string, unknown> | undefined {
  let current = raw
  const seen = new Set<string>()
  while (isObject(current) && "$ref" in current) {
    const ref = current.$ref
    if (typeof ref !== "string") {
      ctx.fail(path, "$ref must be a string.")
      return undefined
    }
    if (seen.has(ref)) {
      ctx.fail(path, `Circular $ref '${ref}'.`)
      return undefined
    }
    seen.add(ref)
    const next = resolveRef(ctx.root, ref)
    if (next === undefined) {
      ctx.fail(path, `Unknown $ref '${ref}'.`)
      return undefined
    }
    current = next
  }
  if (!isObject(current)) {
    ctx.fail(path, "Expected an object.")
    return undefined
  }
  return current
}

function normalizeSchema(raw: unknown, path: Path, ctx: SchemaContext): Record<string, unknown> | undefined {
  if (!isObject(raw)) {
    ctx.fail(path, "Schema must be an object.")
    return undefined
  }
  if ("$ref" in raw) {
    const ref = raw.$ref
    if (typeof ref !== "string") {
      ctx.fail(path, "$ref must be a string.")
      return undefined
    }
    if (ctx.refs.has(ref)) {
      ctx.fail(path, `Circular $ref '${ref}'.`)
      return undefined
    }
    const resolved = resolveRef(ctx.root, ref)
    if (resolved === undefined) {
      ctx.fail(path, `Unknown $ref '${ref}'.`)
      return undefined
    }
    const refs = new Set(ctx.refs)
    refs.add(ref)
    return normalizeSchema(resolved, path, { ...ctx, refs })
  }
  if (raw.allOf !== undefined) return normalizeAllOf(raw, path, ctx)

  for (const key of Object.keys(raw)) {
    if (SCHEMA_KEYWORDS.has(key) || key === "oneOf" || key === "nullable") continue
    ctx.warn([...path, key], `Unsupported schema keyword '${key}' was removed.`)
  }
  let types: string[] | undefined
  if (raw.type !== undefined) {
    const list = typeof raw.type === "string" ? [raw.type] : Array.isArray(raw.type) ? raw.type : undefined
    if (!list || !list.length || list.some((value) => typeof value !== "string" || !SCHEMA_TYPES.has(value))) {
      ctx.fail([...path, "type"], "type must be one of string, number, integer, boolean, null, array, object.")
      return undefined
    }
    types = [...new Set(list as string[])]
  }
  const nullable = raw.nullable === true
  if (raw.nullable !== undefined) ctx.warn([...path, "nullable"], "Unsupported schema keyword 'nullable' was removed.")
  const description =
    typeof raw.description === "string"
      ? raw.description
      : raw.description !== undefined
        ? (ctx.warn([...path, "description"], "Schema description must be a string and was removed."), undefined)
        : undefined

  if (raw.oneOf !== undefined || raw.anyOf !== undefined) {
    const key = raw.oneOf !== undefined ? "oneOf" : "anyOf"
    if (raw.oneOf !== undefined) ctx.warn([...path, "oneOf"], "oneOf was converted to anyOf.")
    const optionsRaw = raw[key]
    if (!Array.isArray(optionsRaw) || !optionsRaw.length) {
      ctx.fail([...path, key], `${key} must be a nonempty list of schemas.`)
      return undefined
    }
    const options: Record<string, unknown>[] = []
    let ok = true
    optionsRaw.forEach((option, index) => {
      const normalized = normalizeSchema(option, [...path, key, index], ctx)
      if (normalized) options.push(normalized)
      else ok = false
    })
    if (!ok) return undefined
    const out: Record<string, unknown> = { anyOf: options }
    if (types) out.type = singleOrList(types)
    if (description !== undefined) out.description = description
    return out
  }

  let enumValues: string[] | undefined
  if (raw.enum !== undefined) {
    if (!Array.isArray(raw.enum) || !raw.enum.length) {
      ctx.fail([...path, "enum"], "enum must be a nonempty list of strings.")
      return undefined
    }
    const strings = raw.enum.filter((value): value is string => typeof value === "string")
    if (strings.length !== raw.enum.length) ctx.warn([...path, "enum"], "Non-string enum values were removed.")
    if (!strings.length) {
      ctx.fail([...path, "enum"], "enum must contain at least one string value.")
      return undefined
    }
    enumValues = [...new Set(strings)]
  }
  if (!types) {
    if (raw.properties !== undefined || raw.required !== undefined || raw.additionalProperties !== undefined)
      types = ["object"]
    else if (raw.items !== undefined) types = ["array"]
    else if (enumValues) types = ["string"]
    else {
      ctx.fail([...path, "type"], "Schema needs a supported type.")
      return undefined
    }
  }
  if (nullable && !types.includes("null")) types = [...types, "null"]
  const out: Record<string, unknown> = { type: singleOrList(types) }
  if (description !== undefined) out.description = description
  if (enumValues) out.enum = enumValues

  if (types.includes("object")) {
    const rawProperties = raw.properties
    const properties: Record<string, unknown> = {}
    if (rawProperties !== undefined) {
      if (!isObject(rawProperties)) {
        ctx.fail([...path, "properties"], "properties must be an object.")
        return undefined
      }
      for (const [key, value] of Object.entries(rawProperties)) {
        const normalized = normalizeSchema(value, [...path, "properties", key], ctx)
        if (!normalized) return undefined
        properties[key] = normalized
      }
    }
    out.properties = properties
    const keptRequired: string[] = []
    if (raw.required !== undefined) {
      if (!Array.isArray(raw.required)) {
        ctx.fail([...path, "required"], "required must be an array of property names.")
        return undefined
      }
      raw.required.forEach((entry, index) => {
        if (typeof entry !== "string") {
          ctx.warn([...path, "required", index], "required entries must be property names.")
          return
        }
        if (!(entry in properties)) {
          ctx.warn([...path, "required", index], `Required property '${entry}' is not defined in properties.`)
          return
        }
        if (!keptRequired.includes(entry)) keptRequired.push(entry)
      })
    }
    out.required = keptRequired
    if (raw.additionalProperties !== false)
      ctx.warn([...path, "additionalProperties"], "Object schema additionalProperties was set to false.")
    out.additionalProperties = false
  } else {
    for (const key of ["properties", "required", "additionalProperties"]) {
      if (key in raw) ctx.warn([...path, key], `Schema keyword '${key}' is only valid for type object and was removed.`)
    }
  }
  if (types.includes("array")) {
    if (raw.items === undefined) {
      ctx.fail([...path, "items"], "Array schemas need items.")
      return undefined
    }
    const items = normalizeSchema(raw.items, [...path, "items"], ctx)
    if (!items) return undefined
    out.items = items
  } else if ("items" in raw) {
    ctx.warn([...path, "items"], "Schema keyword 'items' is only valid for type array and was removed.")
  }
  return out
}

function normalizeAllOf(
  raw: Record<string, unknown>,
  path: Path,
  ctx: SchemaContext,
): Record<string, unknown> | undefined {
  if (!Array.isArray(raw.allOf) || !raw.allOf.length) {
    ctx.fail([...path, "allOf"], "allOf must be a nonempty list of schemas.")
    return undefined
  }
  const baseKeys = Object.keys(raw).filter((key) => key !== "allOf")
  const baseHasSchema = baseKeys.some((key) => SCHEMA_HINTS.has(key))
  const parts: Record<string, unknown>[] = []
  if (baseHasSchema) {
    const base = { ...raw }
    delete base.allOf
    const normalizedBase = normalizeSchema(base, path, ctx)
    if (!normalizedBase) return undefined
    parts.push(normalizedBase)
  } else {
    for (const key of baseKeys) {
      if (key === "description") continue
      if (key === "nullable") {
        ctx.warn([...path, "nullable"], "Unsupported schema keyword 'nullable' was removed.")
        continue
      }
      ctx.warn([...path, key], `Unsupported schema keyword '${key}' was removed.`)
    }
  }
  let ok = true
  raw.allOf.forEach((entry, index) => {
    const normalized = normalizeSchema(entry, [...path, "allOf", index], ctx)
    if (normalized) parts.push(normalized)
    else ok = false
  })
  if (!ok) return undefined
  const properties: Record<string, unknown> = {}
  const required = new Set<string>()
  for (const part of parts) {
    if (part.type !== "object" || Array.isArray(part.type) || part.anyOf !== undefined || part.enum !== undefined) {
      ctx.fail([...path, "allOf"], "Only object schemas can be merged with allOf.")
      return undefined
    }
    const partProperties = isObject(part.properties) ? part.properties : {}
    for (const [key, value] of Object.entries(partProperties)) {
      if (key in properties && JSON.stringify(properties[key]) !== JSON.stringify(value)) {
        ctx.fail([...path, "allOf"], `allOf defines property '${key}' more than once with different schemas.`)
        return undefined
      }
      properties[key] = value
    }
    for (const name of Array.isArray(part.required) ? part.required : []) {
      if (typeof name === "string") required.add(name)
    }
  }
  const description =
    typeof raw.description === "string"
      ? raw.description
      : parts.map((part) => part.description).find((value) => typeof value === "string")
  return {
    type: "object",
    properties,
    required: [...required],
    additionalProperties: false,
    ...(description === undefined ? {} : { description }),
  }
}

function singleOrList(types: string[]) {
  return types.length === 1 ? types[0]! : types
}

function resolveRef(root: unknown, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined
  let segments: string[]
  try {
    segments = ref
      .slice(2)
      .split("/")
      .map((segment) => decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~"))
  } catch {
    return undefined
  }
  let current: unknown = root
  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined
      current = current[index]
      continue
    }
    if (!isObject(current) || !(segment in current)) return undefined
    current = current[segment]
  }
  return current
}

function suggestedName(operationId: unknown, method: string, path: string, used: Set<string>, warn: Warn): string {
  let base = typeof operationId === "string" && operationId.trim() ? snakeCase(operationId) : ""
  if (!/^[a-z][a-z0-9_]*$/.test(base)) {
    const segments = path
      .split("/")
      .filter(Boolean)
      .map((segment) => segment.replace(/[{}]/g, "").replace(/[^A-Za-z0-9]+/g, "_"))
      .filter(Boolean)
    base = [method.toLowerCase(), ...segments]
      .join("_")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "")
    if (!/^[a-z]/.test(base)) base = `op_${base}`
  }
  base = base.slice(0, 48).replace(/_+$/g, "")
  if (!base) base = method.toLowerCase()
  let name = base
  let counter = 2
  while (used.has(name)) {
    const suffix = `_${counter}`
    const trimmed = base.slice(0, 48 - suffix.length).replace(/_+$/g, "")
    name = `${trimmed}${suffix}`
    counter += 1
  }
  if (name !== base) warn(["name"], `Operation name '${base}' is already used; renamed to '${name}'.`)
  used.add(name)
  return name
}

function snakeCase(value: string) {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase()
}

function describe(operation: Record<string, unknown>, method: string, path: string) {
  for (const value of [operation.summary, operation.description, operation.operationId]) {
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return `${method} ${path}`
}

function categoryOf(tags: unknown): { category: string | null; warning?: string } {
  if (!Array.isArray(tags) || typeof tags[0] !== "string") return { category: null }
  const raw = tags[0]
  const trimmed = raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/^-+|-+$/g, "")
  const category = trimmed.slice(0, 40).replace(/-+$/g, "")
  if (!category || !/^[a-z0-9][a-z0-9-]*$/.test(category))
    return { category: null, warning: `Tag '${raw}' is not a valid category and was omitted.` }
  return { category }
}

function riskOf(method: string): Toolbox.Risk {
  if (method === "GET") return "read"
  if (method === "DELETE") return "destructive"
  if (method === "POST" || method === "PUT" || method === "PATCH") return "write"
  return "read"
}

function failed(path: Path, message: string): { errors: Toolbox.FieldError[] } {
  return { errors: [{ path, message }] }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

const CURATION_KEYS = new Set(["x-xone-include", "x-xone-name", "x-xone-risk", "x-xone-trust", "x-xone-select"])

interface Curation {
  include?: boolean
  name?: string
  risk?: Toolbox.Risk
  trust?: Toolbox.Trust
  select?: string[]
}

export type CompileResult =
  | {
      source: Toolbox.ApiSource
      operations: Toolbox.HttpOperation[]
      info: OpenApi.DocumentInfo
      warnings: Toolbox.FieldError[]
    }
  | { errors: Toolbox.FieldError[] }

/** Loads the stored document, verifies its hash, applies the overlay and compiles the included operations. */
export async function compileSource(files: FileStore.Store, source: Toolbox.OpenApiSource): Promise<CompileResult> {
  const loaded = await FileStore.getOpenApiDocument(files, source.document)
  if ("error" in loaded)
    return {
      errors: [
        {
          path: ["document"],
          message:
            loaded.error === "missing"
              ? `OpenAPI document file '${source.document.fileID}' is missing from the file store.`
              : loaded.error === "hash_mismatch"
                ? `OpenAPI document hash does not match '${source.document.hash}'.`
                : "The stored OpenAPI document is not valid JSON.",
        },
      ],
    }
  return compileDocument(source, loaded.document)
}

/**
 * Applies the Overlay 1.0 curation to a parsed document and compiles compatible operations into HttpOperations.
 * Operations are included unless the overlay sets `x-xone-include: false`.
 */
export function compileDocument(source: Toolbox.OpenApiSource, inputDocument: unknown): CompileResult {
  const overlaid = applyOverlay(inputDocument, source.overlay)
  if ("errors" in overlaid) return overlaid
  const document = overlaid.document
  const parsed = importDocument(document)
  if ("errors" in parsed) return parsed
  const warnings = [...parsed.warnings]
  const errors: Toolbox.FieldError[] = []
  const operations: Toolbox.HttpOperation[] = []
  const paths = isObject(document) && isObject(document.paths) ? document.paths : {}
  for (const candidate of parsed.operations) {
    const pathItem = isObject(paths[candidate.path]) ? (paths[candidate.path] as Record<string, unknown>) : {}
    const rawOperation = pathItem[candidate.method.toLowerCase()]
    const operation = isObject(rawOperation) ? rawOperation : {}
    const curated = curationOf(operation)
    if ("errors" in curated) {
      errors.push(
        ...curated.errors.map((error) => ({
          path: ["operations", candidate.key, ...error.path],
          message: error.message,
        })),
      )
      continue
    }
    const curation = curated.curation
    if (curation.include === false) continue
    if (!candidate.compatible || !candidate.operation) {
      const reason =
        candidate.warnings.map((warning) => warning.message).join("; ") || "not compatible with the toolbox executor"
      if (curation.include === true)
        errors.push({
          path: ["operations", candidate.key],
          message: `Operation '${candidate.key}' is incompatible: ${reason}`,
        })
      else
        warnings.push({
          path: ["operations", candidate.key],
          message: `Operation '${candidate.key}' was skipped: ${reason}`,
        })
      continue
    }
    const applied = curatedOperation(candidate.operation, curation)
    if ("errors" in applied) {
      errors.push(
        ...applied.errors.map((error) => ({
          path: ["operations", candidate.key, ...error.path],
          message: error.message,
        })),
      )
      continue
    }
    operations.push(applied.operation)
  }
  if (errors.length) return { errors }
  if (!operations.length)
    return { errors: [{ path: ["operations"], message: "No compatible operations are included from the document." }] }
  const api: Toolbox.ApiSource = {
    type: "api",
    id: source.id,
    name: source.name,
    baseUrl: source.baseUrl,
    credentials: source.credentials,
    allowHosts: source.allowHosts,
    limits: source.limits,
    operations,
  }
  const probe = Toolbox.Spec.parse({
    name: "openapi",
    prefix: "openapi",
    sources: [api],
  })
  const sourceErrors = HttpOperation.validateSpec(probe).map((error) => ({
    path:
      error.path[0] === "sources" && error.path[1] === 0 ? error.path.slice(2) : error.path.map((part) => String(part)),
    message: error.message,
  }))
  if (sourceErrors.length) return { errors: sourceErrors }
  return { source: api, operations, info: parsed.info, warnings }
}

/** Applies OpenAPI Overlay 1.0 actions to a document copy. Supports `$`, dot keys, quoted keys, indexes and `*`. */
export function applyOverlay(
  inputDocument: unknown,
  overlay: Toolbox.OpenApiOverlay,
): { document: unknown } | { errors: Toolbox.FieldError[] } {
  if (overlay.overlay !== undefined && !/^1\.0\.\d+$/.test(overlay.overlay))
    return {
      errors: [{ path: ["overlay", "overlay"], message: "Only OpenAPI Overlay 1.0 is supported." }],
    }
  const document = structuredClone(inputDocument)
  const errors: Toolbox.FieldError[] = []
  overlay.actions.forEach((action, index) => {
    const at = ["overlay", "actions", index]
    for (const key of Object.keys(action.update)) {
      if (key.startsWith("x-xone-") && !CURATION_KEYS.has(key))
        errors.push({
          path: [...at, "update", key],
          message: `Unknown overlay key '${key}'; use x-xone-include, x-xone-name, x-xone-risk, x-xone-trust or x-xone-select.`,
        })
    }
    const nodes = resolveTargets(document, action.target)
    if (!nodes) {
      errors.push({
        path: [...at, "target"],
        message: `Use a JSONPath target such as $.paths['/orders'].get, not '${action.target}'.`,
      })
      return
    }
    if (!nodes.length) {
      errors.push({
        path: [...at, "target"],
        message: `Overlay target '${action.target}' matches nothing in the document.`,
      })
      return
    }
    for (const node of nodes) {
      if (!isObject(node)) {
        errors.push({
          path: [...at, "target"],
          message: `Overlay target '${action.target}' is not an object.`,
        })
        continue
      }
      mergeObject(node, action.update as Record<string, unknown>)
    }
  })
  return errors.length ? { errors } : { document }
}

function curationOf(operation: Record<string, unknown>): { curation: Curation } | { errors: Toolbox.FieldError[] } {
  const errors: Toolbox.FieldError[] = []
  const keys: Record<string, unknown> = {}
  for (const key of Object.keys(operation)) {
    if (!key.startsWith("x-xone-")) continue
    if (!CURATION_KEYS.has(key)) {
      errors.push({ path: [key], message: `Unknown overlay key '${key}'.` })
      continue
    }
    keys[key] = operation[key]
  }
  if (errors.length) return { errors }
  const parsed = Toolbox.OpenApiOverlayUpdate.safeParse(keys)
  if (!parsed.success)
    return {
      errors: parsed.error.issues.map((issue) => ({
        path: issue.path.map((part) => String(part)),
        message: issue.message,
      })),
    }
  const data = parsed.data
  const curation: Curation = {
    ...(data["x-xone-include"] === undefined ? {} : { include: data["x-xone-include"] }),
    ...(data["x-xone-name"] === undefined ? {} : { name: data["x-xone-name"] }),
    ...(data["x-xone-risk"] === undefined ? {} : { risk: data["x-xone-risk"] }),
    ...(data["x-xone-trust"] === undefined ? {} : { trust: data["x-xone-trust"] }),
    ...(data["x-xone-select"] === undefined ? {} : { select: data["x-xone-select"] }),
  }
  return { curation }
}

function curatedOperation(
  base: Toolbox.HttpOperation,
  curation: Curation,
): { operation: Toolbox.HttpOperation } | { errors: Toolbox.FieldError[] } {
  const draft: Record<string, unknown> = { ...base }
  if (curation.name !== undefined) draft.name = curation.name
  if (curation.risk !== undefined) draft.risk = curation.risk
  if (curation.trust !== undefined) draft.trust = curation.trust
  if (curation.select !== undefined) draft.response = { ...base.response, select: curation.select }
  const parsed = Toolbox.HttpOperation.safeParse(draft)
  if (!parsed.success)
    return {
      errors: parsed.error.issues.map((issue) => ({
        path: ["operation", ...issue.path.map((part) => String(part))],
        message: issue.message,
      })),
    }
  return { operation: parsed.data }
}

function resolveTargets(root: unknown, target: string): unknown[] | undefined {
  if (!target.startsWith("$")) return undefined
  let nodes: unknown[] = [root]
  let index = 1
  while (index < target.length) {
    const char = target[index]
    if (char === ".") {
      index += 1
      if (target[index] === "*") {
        index += 1
        nodes = nodes.flatMap((node) =>
          Array.isArray(node) ? node : isObject(node) ? Object.values(node) : ([] as unknown[]),
        )
        continue
      }
      const start = index
      while (index < target.length && target[index] !== "." && target[index] !== "[") index += 1
      const key = target.slice(start, index)
      if (!key) return undefined
      nodes = nodes.flatMap((node) => (isObject(node) && key in node ? [node[key]] : []))
      continue
    }
    if (char === "[") {
      index += 1
      const quote = target[index]
      if (quote === "'" || quote === '"') {
        index += 1
        let key = ""
        while (index < target.length && target[index] !== quote) {
          if (target[index] === "\\" && index + 1 < target.length) {
            key += target[index + 1]
            index += 2
          } else {
            key += target[index]
            index += 1
          }
        }
        if (target[index] !== quote) return undefined
        index += 1
        if (target[index] !== "]") return undefined
        index += 1
        nodes = nodes.flatMap((node) => (isObject(node) && key in node ? [node[key]] : []))
        continue
      }
      const start = index
      while (index < target.length && target[index] !== "]") index += 1
      if (index >= target.length) return undefined
      const raw = target.slice(start, index).trim()
      index += 1
      if (raw === "*")
        nodes = nodes.flatMap((node) =>
          Array.isArray(node) ? node : isObject(node) ? Object.values(node) : ([] as unknown[]),
        )
      else if (/^\d+$/.test(raw)) {
        const position = Number(raw)
        nodes = nodes.flatMap((node) => (Array.isArray(node) && position < node.length ? [node[position]] : []))
      } else if (raw) nodes = nodes.flatMap((node) => (isObject(node) && raw in node ? [node[raw]] : []))
      else return undefined
      continue
    }
    return undefined
  }
  return nodes
}

function mergeObject(target: Record<string, unknown>, update: Record<string, unknown>) {
  for (const [key, value] of Object.entries(update)) {
    const current = target[key]
    if (isObject(value) && isObject(current)) mergeObject(current, value)
    else target[key] = structuredClone(value)
  }
}
