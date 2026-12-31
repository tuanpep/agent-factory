export * as ToolboxManifest from "./toolbox-manifest"

import { z } from "zod"

import { Id } from "./id"
import { Toolbox } from "./toolbox"

/** The manifest format this build reads and writes. */
export const API_VERSION = "xone.dev/toolbox/v1"

const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _")
const SourceID = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
const AuthID = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
const Host = z.string().min(1)
const Url = z.url()

const AuthBase = {
  /** Named by sources when they select this scheme. */
  id: AuthID,
  /** Exact hosts this scheme may send credentials to. */
  hosts: z.array(Host).min(1),
}

export const ApiKeyAuth = z.strictObject({
  ...AuthBase,
  type: z.literal("apiKey"),
  in: z.enum(["header", "query"]).default("header"),
  name: z.string().regex(/^[A-Za-z0-9-]+$/, "Use an HTTP header or query parameter name"),
})
export type ApiKeyAuth = z.infer<typeof ApiKeyAuth>

export const BearerAuth = z.strictObject({
  ...AuthBase,
  type: z.literal("bearer"),
})
export type BearerAuth = z.infer<typeof BearerAuth>

export const BasicAuth = z.strictObject({
  ...AuthBase,
  type: z.literal("basic"),
})
export type BasicAuth = z.infer<typeof BasicAuth>

export const OAuth2Auth = z
  .strictObject({
    ...AuthBase,
    type: z.literal("oauth2"),
    flow: z.enum(["authorizationCode", "clientCredentials"]),
    authorizationUrl: Url.optional(),
    tokenUrl: Url,
    scopes: z.array(z.string().min(1)).default([]),
  })
  .refine((value) => value.flow !== "authorizationCode" || value.authorizationUrl !== undefined, {
    path: ["authorizationUrl"],
    message: "An authorizationCode flow needs an authorizationUrl",
  })
export type OAuth2Auth = z.infer<typeof OAuth2Auth>

/** An auth requirement declared by the toolbox. Values and connections never appear in a manifest. */
export const Auth = z.discriminatedUnion("type", [ApiKeyAuth, BearerAuth, BasicAuth, OAuth2Auth])
export type Auth = z.infer<typeof Auth>

/** A source whose OpenAPI document and optional overlay are referenced by path next to the manifest. */
export const OpenApiSource = z.strictObject({
  type: z.literal("openapi"),
  id: SourceID.default("openapi"),
  name: z.string().min(1).max(80).default("OpenAPI"),
  document: z.string().min(1),
  overlay: z.string().min(1).optional(),
})
export type OpenApiSource = z.infer<typeof OpenApiSource>

export const Source = z.discriminatedUnion("type", [Toolbox.ApiSource, Toolbox.NativeSource, OpenApiSource])
export type Source = z.infer<typeof Source>

/** Saved test case assertions. `status` is a class such as `2xx` or an exact status code. */
export const Expect = z
  .strictObject({
    status: z
      .union([
        z.string().regex(/^[1-5]xx$/, "Use a status class such as 2xx or an exact code"),
        z.number().int().min(100).max(599),
      ])
      .optional(),
    matchesOutputSchema: z.boolean().optional(),
  })
  .prefault({})
export type Expect = z.infer<typeof Expect>

export const Test = z.strictObject({
  operation: Toolbox.OperationName,
  arguments: z.record(z.string(), z.unknown()).default({}),
  expect: Expect,
})
export type Test = z.infer<typeof Test>

/** A portable toolbox description. Every object refuses unknown keys so a typo cannot silently do nothing. */
export const Info = z.strictObject({
  apiVersion: z.literal(API_VERSION),
  name: Name,
  prefix: Toolbox.Prefix,
  title: z.string().default(""),
  description: z.string().default(""),
  category: Toolbox.Category.default("common"),
  /** Accepted for round-tripping an exported manifest. The server computes the next version, so import ignores it. */
  version: z.string().min(1).optional(),
  auth: z.array(Auth).default([]),
  sources: z.array(Source).default([]),
  /** Declarative composite tools. Older builds reject a manifest that carries this key. */
  composites: z.array(Toolbox.Composite).default([]),
  tests: z.array(Test).default([]),
})
export type Info = z.infer<typeof Info>

/** Alias for callers that name the document rather than its role. */
export const Manifest = Info
export type Manifest = Info

/** Query for exporting a specific version; omitted exports the head draft. */
export const ExportQuery = z.object({
  version: z.string().trim().min(1).optional(),
})
export type ExportQuery = z.infer<typeof ExportQuery>

/**
 * Import a manifest into a new toolbox or the optional target toolbox's draft. It never publishes. `version` is
 * accepted on the manifest and stripped here so import cannot treat it as a server-assigned version.
 */
export const ImportInput = z
  .strictObject({
    manifest: Info,
    toolboxID: Id.Toolbox.optional(),
    expectedDraftVersion: z.number().int().positive().optional(),
  })
  .transform(({ manifest, ...target }) => {
    const { version: _ignored, ...imported } = manifest
    return { ...target, manifest: imported }
  })
export type ImportInput = z.output<typeof ImportInput>

/** Parse a manifest or report every refusal with its field path, such as `["sources", 0, "document"]`. */
export function parse(value: unknown): { manifest: Info } | { errors: Toolbox.FieldError[] } {
  const parsed = Info.safeParse(value)
  if (parsed.success) return { manifest: parsed.data }
  return {
    errors: parsed.error.issues.flatMap((issue) => {
      const path = issue.path.map((part) => (typeof part === "number" ? part : String(part)))
      // Zod reports unknown keys on the containing object, so name each refused key in its own path.
      if (issue.code === "unrecognized_keys")
        return issue.keys.map((key) => ({ path: [...path, key], message: `Unrecognized key: "${key}"` }))
      return [{ path, message: issue.message }]
    }),
  }
}
