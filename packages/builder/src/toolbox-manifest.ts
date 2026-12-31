export * as ToolboxManifest from "./toolbox-manifest"

import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"
import { API_VERSION, ExportQuery, ImportInput, Info, parse } from "@xone/contracts/toolbox-manifest"
import { Tool } from "@xone/agent/tool"
import { Composite } from "@xone/tools/composite"
import { HttpOperation } from "@xone/tools/http-operation"
import { Native } from "@xone/tools/native"
import { z } from "zod"

import { ToolboxOpenApi } from "./toolbox-openapi"

export interface ConvertOptions {
  /** Parsed OpenAPI documents keyed by the manifest source's `document` path or its `id`. */
  documents?: Readonly<Record<string, unknown>>
}

export type Saved = { detail: Toolbox.Detail } | { errors: Toolbox.FieldError[] } | { conflict: Toolbox.Conflict }

/** The subset of `Builder.Info["toolboxes"]` manifest import and export use. */
export interface ToolboxApi {
  get(id: string): Toolbox.Detail | undefined
  version(id: string, version: number): Toolbox.VersionDetail | undefined
  create(input: Toolbox.Input, actor: Auth.Actor): Promise<Saved>
  update(id: string, input: Toolbox.UpdateInput, actor: Auth.Actor): Promise<Saved | undefined>
}

/** Convert a manifest to the toolbox spec this build stores, expanding OpenAPI sources from `options.documents`. */
export function toSpec(
  value: unknown,
  options: ConvertOptions = {},
): { spec: Toolbox.Spec } | { errors: Toolbox.FieldError[] } {
  const parsed = parse(value)
  if ("errors" in parsed) return parsed
  return convertInfo(parsed.manifest, options)
}

/** Convert a stored toolbox spec to a portable manifest, optionally naming the exported version. */
export function toManifest(spec: Toolbox.Spec, version?: number | string): Info {
  return Info.parse({
    apiVersion: API_VERSION,
    name: spec.name,
    prefix: spec.prefix,
    title: "",
    description: spec.description,
    category: spec.category,
    ...(version === undefined ? {} : { version: String(version) }),
    auth: [],
    sources: structuredClone(spec.sources),
    ...(spec.composites.length ? { composites: structuredClone(spec.composites) } : {}),
    tests: [],
  })
}

/** Parse and validate a manifest, returning errors with paths in manifest terms. */
export function validate(value: unknown, options: ConvertOptions = {}): Toolbox.FieldError[] {
  const parsed = parse(value)
  if ("errors" in parsed) return parsed.errors
  const converted = convertInfo(parsed.manifest, options)
  if ("errors" in converted) return converted.errors
  return validateSpecForManifest(parsed.manifest, converted.spec)
}

/**
 * Create a new toolbox draft from a manifest, or replace the target toolbox's draft. Only `create`/`update` are
 * used, so import never publishes. `expectedDraftVersion` guards the target draft write.
 */
export async function importDraft(
  toolboxes: ToolboxApi,
  value: unknown,
  actor: Auth.Actor,
  options: ConvertOptions = {},
): Promise<Saved | undefined> {
  const parsed = ImportInput.safeParse(value)
  if (!parsed.success) return { errors: importErrors(parsed.error.issues) }
  const { manifest, toolboxID, expectedDraftVersion } = parsed.data
  const existing = toolboxID === undefined ? undefined : toolboxes.get(toolboxID)
  if (toolboxID !== undefined && !existing) return undefined
  const converted = convertInfo(manifest, options)
  if ("errors" in converted) return converted
  const errors = validateSpecForManifest(manifest, converted.spec)
  if (errors.length) return { errors }
  if (toolboxID === undefined) {
    if (expectedDraftVersion !== undefined)
      return {
        errors: [{ path: ["expectedDraftVersion"], message: "expectedDraftVersion is only valid with toolboxID" }],
      }
    return toolboxes.create(converted.spec, actor)
  }
  const update: Toolbox.UpdateInput = {
    ...converted.spec,
    ...(expectedDraftVersion === undefined ? {} : { expectedDraftVersion }),
  }
  return toolboxes.update(toolboxID, update, actor)
}

/** Export a manifest from the head draft, or from one published version or the current draft when named. */
export function exportManifest(
  toolboxes: Pick<ToolboxApi, "get" | "version">,
  id: string,
  query: ExportQuery = {},
): Info | undefined {
  const parsedQuery = ExportQuery.safeParse(query)
  if (!parsedQuery.success) return undefined
  const detail = toolboxes.get(id)
  if (!detail) return undefined
  if (parsedQuery.data.version === undefined) return toManifest(detail.spec, detail.draftVersion)
  const version = Number(parsedQuery.data.version)
  if (!Number.isInteger(version) || version < 1) return undefined
  const record = toolboxes.version(id, version)
  if (!record) return undefined
  const currentDraft = record.status === "draft" && record.version === detail.draftVersion
  if (record.status !== "published" && !currentDraft) return undefined
  return toManifest(record.spec, record.version)
}

function convertInfo(
  manifest: Info,
  options: ConvertOptions,
): { spec: Toolbox.Spec } | { errors: Toolbox.FieldError[] } {
  const errors: Toolbox.FieldError[] = []
  if (manifest.auth.length)
    errors.push({
      path: ["auth"],
      message: "Auth schemes are not stored in a toolbox spec yet; bind credentials on the API source",
    })
  if (manifest.tests.length)
    errors.push({ path: ["tests"], message: "Saved test cases are not stored in a toolbox spec yet" })
  const sources: Toolbox.ToolboxSourceRef[] = []
  manifest.sources.forEach((source, index) => {
    if (source.type !== "openapi") {
      sources.push(structuredClone(source))
      return
    }
    const expanded = expandOpenApi(source, index, options)
    if ("errors" in expanded) errors.push(...expanded.errors)
    else sources.push(expanded.source)
  })
  if (errors.length) return { errors }
  const parsed = Toolbox.Spec.safeParse({
    name: manifest.name,
    description: manifest.description,
    category: manifest.category,
    prefix: manifest.prefix,
    enabled: true,
    sources,
    composites: structuredClone(manifest.composites),
  })
  if (!parsed.success) return { errors: issuesToFieldErrors(parsed.error.issues, false) }
  return { spec: parsed.data }
}

function expandOpenApi(
  source: Extract<Info["sources"][number], { type: "openapi" }>,
  index: number,
  options: ConvertOptions,
): { source: Toolbox.ApiSource } | { errors: Toolbox.FieldError[] } {
  const at = ["sources", index]
  const errors: Toolbox.FieldError[] = []
  if (source.overlay !== undefined)
    errors.push({ path: [...at, "overlay"], message: "OpenAPI overlays are not supported yet" })
  const document = options.documents?.[source.document] ?? options.documents?.[source.id]
  if (document === undefined)
    errors.push({ path: [...at, "document"], message: `OpenAPI document '${source.document}' was not provided` })
  if (errors.length) return { errors }
  const imported = ToolboxOpenApi.importDocument(document)
  if ("errors" in imported)
    return {
      errors: imported.errors.map((error) => ({
        path: [...at, "document", ...(error.path[0] === "document" ? error.path.slice(1) : error.path)],
        message: error.message,
      })),
    }
  if (!imported.info.baseUrl)
    return {
      errors: [
        {
          path: [...at, "document"],
          message: "The OpenAPI document has no usable server URL to use as the API base URL",
        },
      ],
    }
  const incompatible = imported.operations.filter((candidate) => !candidate.compatible || !candidate.operation)
  if (incompatible.length)
    return {
      errors: incompatible.map((candidate) => ({
        path: [...at, "document"],
        message: `Operation '${candidate.key}' is not compatible: ${
          candidate.warnings.map((warning) => warning.message).join("; ") || "not supported"
        }`,
      })),
    }
  if (!imported.operations.length)
    return { errors: [{ path: [...at, "document"], message: "The OpenAPI document has no supported operations" }] }
  const parsed = Toolbox.ApiSource.safeParse({
    type: "api",
    id: source.id,
    name: source.name,
    baseUrl: imported.info.baseUrl,
    operations: imported.operations.flatMap((candidate) => (candidate.operation ? [candidate.operation] : [])),
  })
  if (!parsed.success)
    return {
      errors: parsed.error.issues.map((issue) => ({
        path: [...at, "document", ...manifestPath(issue.path)],
        message: issue.message,
      })),
    }
  return { source: parsed.data }
}

function validateSpecForManifest(manifest: Info, spec: Toolbox.Spec): Toolbox.FieldError[] {
  const source = spec.sources[0]
  const errors = [
    ...(source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(spec)),
    ...Composite.validate(spec, manifestBases(spec), {
      requireSchemas: spec.sources[0]?.type === "api" || spec.sources[0]?.type === "openapi",
    }),
  ]
  return errors.map((error) => {
    if (error.path[0] !== "sources" || typeof error.path[1] !== "number") return error
    const manifestSource = manifest.sources[error.path[1]]
    if (manifestSource?.type !== "openapi") return error
    return { path: ["sources", error.path[1], "document"], message: error.message }
  })
}

function manifestBases(spec: Toolbox.Spec): Composite.Base[] {
  const source = spec.sources[0]
  if (!source) return []
  if (source.type === "api" || source.type === "openapi")
    return source.operations.map((operation) => ({
      localName: operation.name,
      http: true,
      tool: HttpOperation.create({
        prefix: spec.prefix,
        source: source.type === "openapi" ? { ...source, type: "api" } : source,
        operation,
        resolveSecret: () => {
          throw new Error("secret")
        },
      }),
    }))
  const names = source.type === "native" ? source.tools : (source.tools ?? [])
  return names.map((name) => ({
    localName: name,
    http: false,
    tool: Tool.define({
      name: source.type === "native" ? name : `${spec.prefix}_${name}`,
      description: name,
      input: z.unknown(),
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      strict: false,
      execute: async () => "",
      effect: "read",
      trust: "trusted",
    }),
  }))
}

function issuesToFieldErrors(
  issues: readonly {
    code: string
    path: readonly (string | number | symbol)[]
    message: string
    keys?: string[]
  }[],
  stripManifest: boolean,
): Toolbox.FieldError[] {
  return issues.flatMap((issue) => {
    const raw = stripManifest && issue.path[0] === "manifest" ? issue.path.slice(1) : issue.path
    const path = manifestPath(raw)
    if (issue.code === "unrecognized_keys" && issue.keys)
      return issue.keys.map((key) => ({ path: [...path, key], message: `Unrecognized key: "${key}"` }))
    return [{ path, message: issue.message }]
  })
}

function importErrors(issues: Parameters<typeof issuesToFieldErrors>[0]): Toolbox.FieldError[] {
  return issuesToFieldErrors(issues, true)
}

function manifestPath(path: readonly (string | number | symbol)[]): (string | number)[] {
  return path.map((part) => (typeof part === "number" ? part : String(part)))
}
