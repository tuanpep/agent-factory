export * as Toolbox from "./toolbox"

import { z } from "zod"

import { Id } from "./id"
import { McpApp } from "./mcp-app"
import { JsonSchema } from "./json-schema"
import { ToolboxReview } from "./toolbox-review"

/** What an operation can do. Write and destructive operations default to `ask`; destructive ones are never remembered. */
export const Risk = z.enum(["read", "write", "destructive"])
export type Risk = z.infer<typeof Risk>

/**
 * Whether tool output is trusted content from inside the run or untrusted content from outside it. Untrusted output
 * taints the run and reaches the model inside an `<untrusted_data>` envelope.
 */
export const Trust = z.enum(["trusted", "untrusted"])
export type Trust = z.infer<typeof Trust>

/** One problem in a toolbox definition, at a path such as `["sources", 0, "operations", 1, "path"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>

/** A secret is referenced by name only. Its value is resolved at the edge that sends a request. */
export const SecretName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, "Use a secret name such as ORDERS_TOKEN")
export const OperationName = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and _")
  .max(48)
export const Prefix = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(24)
export const Category = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)

/** An exact published version such as `1.4.2`. Ranges and channels are never stored as a version. */
export const SemVer = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "Use an exact version such as 1.4.2")
export type SemVer = z.infer<typeof SemVer>

/** A named release channel such as `stable` or `beta`. */
export const Channel = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, "Use a channel name such as stable")
  .max(24)
export type Channel = z.infer<typeof Channel>

/** How an agent selects a toolbox version: exact semver, a patch or compatible range, or a channel name. */
export const VersionRange = z.union([
  SemVer,
  z.string().regex(/^~(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "Use a range such as ~1.4"),
  z.string().regex(/^\^(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "Use a range such as ^1.4"),
  Channel,
])
export type VersionRange = z.infer<typeof VersionRange>

/** A credential header bound to one exact approved host and scheme. The stored definition holds only the secret name. */
export const Credential = z.strictObject({
  secret: SecretName,
  header: z.string().regex(/^[A-Za-z0-9-]+$/, "Use an HTTP header name such as Authorization"),
  prefix: z.string().default(""),
  host: z.string().min(1),
  scheme: z.enum(["http", "https"]),
})
export type Credential = z.infer<typeof Credential>

/** ID of one auth scheme within a toolbox. Unique in the toolbox and immutable because connections bind to it. */
export const AuthSchemeID = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and _")
  .max(48)
export type AuthSchemeID = z.infer<typeof AuthSchemeID>

/** An exact lowercase host with an optional explicit port. No wildcard, suffix matching, scheme, path or userinfo. */
export const Host = z
  .string()
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/,
    "Use an exact lowercase host, such as api.orders.example.com, without wildcards, a scheme or a path",
  )
  .refine((value) => {
    const port = value.match(/:(\d{1,5})$/)?.[1]
    return port === undefined || (Number(port) >= 1 && Number(port) <= 65535)
  }, "Use a port from 1 to 65535")
export type Host = z.infer<typeof Host>

/** Transport scheme a bound host must use. HTTP is only for an explicitly approved internal development target. */
export const TransportScheme = z.enum(["https", "http"])
export type TransportScheme = z.infer<typeof TransportScheme>

export const AuthType = z.enum(["apiKey", "bearer", "basic", "oauth2"])
export type AuthType = z.infer<typeof AuthType>

export const OAuthFlow = z.enum(["authorizationCode", "clientCredentials"])
export type OAuthFlow = z.infer<typeof OAuthFlow>

/** An OAuth endpoint: absolute https with a host and no credentials, query or fragment. */
export const OAuthUrl = z
  .string()
  .max(2048, "Use an OAuth URL of at most 2048 characters")
  .refine((value) => {
    if (value.includes("?") || value.includes("#")) return false
    try {
      const url = new URL(value)
      return url.protocol === "https:" && url.host.length > 0 && url.username === "" && url.password === ""
    } catch {
      return false
    }
  }, "Use an absolute https URL with a host and no credentials, query or fragment")
export type OAuthUrl = z.infer<typeof OAuthUrl>

const authCredentialName = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_.~-]+$/, "Use a header or query parameter name")

const schemeBinding = {
  id: AuthSchemeID,
  /** Exact hosts that may receive the credential. Every request must match one of them and the transport scheme. */
  hosts: z.array(Host).min(1),
  scheme: TransportScheme.default("https"),
}

/** API key placed in one declared header or query parameter. */
export const ApiKeyScheme = z.strictObject({
  ...schemeBinding,
  type: z.literal("apiKey"),
  in: z.enum(["header", "query"]).default("header"),
  name: authCredentialName,
})
export type ApiKeyScheme = z.infer<typeof ApiKeyScheme>

export const BearerScheme = z.strictObject({
  ...schemeBinding,
  type: z.literal("bearer"),
})
export type BearerScheme = z.infer<typeof BearerScheme>

export const BasicScheme = z.strictObject({
  ...schemeBinding,
  type: z.literal("basic"),
})
export type BasicScheme = z.infer<typeof BasicScheme>

/** OAuth 2 requirements only: no client secret, token or user consent lives in the toolbox version. */
export const OAuth2Scheme = z
  .strictObject({
    ...schemeBinding,
    type: z.literal("oauth2"),
    flow: OAuthFlow,
    /** Required for authorization-code flow and absent for client-credentials flow. */
    authorizationUrl: OAuthUrl.optional(),
    tokenUrl: OAuthUrl,
    scopes: z.array(z.string().min(1)).default([]),
  })
  .refine((value) => value.flow !== "authorizationCode" || value.authorizationUrl !== undefined, {
    path: ["authorizationUrl"],
    message: "Authorization-code flow needs an authorizationUrl",
  })
  .refine((value) => value.flow !== "clientCredentials" || value.authorizationUrl === undefined, {
    path: ["authorizationUrl"],
    message: "Client-credentials flow has no authorizationUrl",
  })
export type OAuth2Scheme = z.infer<typeof OAuth2Scheme>

/** Declarative auth requirements of a toolbox version. Values live in connections, never in the spec. */
export const AuthScheme = z.union([ApiKeyScheme, BearerScheme, BasicScheme, OAuth2Scheme])
export type AuthScheme = z.infer<typeof AuthScheme>

const authSchemes = z
  .array(AuthScheme)
  .refine(
    (schemes) => new Set(schemes.map((scheme) => scheme.id)).size === schemes.length,
    "List each auth scheme id once",
  )

/** Limits a source applies to every operation. */
export const Limits = z
  .object({
    timeoutMs: z.number().int().positive().default(10_000),
    maxRequestBytes: z
      .number()
      .int()
      .positive()
      .default(64 * 1024),
    maxResponseBytes: z.number().int().positive().default(20_000),
    maxRedirects: z.number().int().nonnegative().default(5),
    /** Retries only apply to idempotent GET requests. */
    retries: z.number().int().nonnegative().default(0),
    /** Zero means no rate limit. */
    rateLimitPerMinute: z.number().int().nonnegative().default(60),
  })
  .prefault({})
export type Limits = z.infer<typeof Limits>

export const HttpMethod = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"])
export type HttpMethod = z.infer<typeof HttpMethod>

/** The fixed query parameters the API source adds to every call of this operation. */
export const Fixed = z
  .strictObject({
    query: z.record(z.string(), z.string()).default({}),
  })
  .prefault({})
export type Fixed = z.infer<typeof Fixed>

export const ResponseSpec = z
  .strictObject({
    /** Top-level response fields the model sees. Unset returns the text body. */
    select: z.array(z.string().min(1)).optional(),
    maxBytes: z.number().int().positive().max(1_000_000).optional(),
  })
  .prefault({})
export type ResponseSpec = z.infer<typeof ResponseSpec>

/** Where one argument is sent in the request. */
export const BindLocation = z.enum(["path", "query", "header", "body", "form"])
export type BindLocation = z.infer<typeof BindLocation>

/** How a bound value is serialized. Values follow the OpenAPI style names. */
export const BindStyle = z.enum(["matrix", "label", "form", "simple", "spaceDelimited", "pipeDelimited", "deepObject"])
export type BindStyle = z.infer<typeof BindStyle>

/** A full binding target. A body binding without `pointer` sends the value as the whole body. */
export const BindTarget = z.strictObject({
  in: BindLocation,
  /** Wire name when it differs from the parameter key, such as a header name. */
  name: z.string().min(1).optional(),
  /** JSON pointer inside the body, such as `/customer/name`. */
  pointer: z.string().regex(/^\//, "Use a JSON pointer such as /customer/name").optional(),
  style: BindStyle.optional(),
  explode: z.boolean().optional(),
})
export type BindTarget = z.infer<typeof BindTarget>

/** One parameter binding: a location shorthand or an explicit target. */
export const Bind = z.union([BindLocation, BindTarget])
export type Bind = z.infer<typeof Bind>

/** Optional output schema and selected response paths such as `items[*].sku`. */
export const OutputSpec = z.strictObject({
  schema: JsonSchema.Info.optional(),
  select: z.array(z.string().min(1)).optional(),
})
export type OutputSpec = z.infer<typeof OutputSpec>

/** One example call, shown to the model on demand and used as a test seed. */
export const Example = z.strictObject({
  arguments: z.record(z.string(), z.unknown()),
})
export type Example = z.infer<typeof Example>

const emptyObjectSchema = () => ({ type: "object", additionalProperties: false, properties: {}, required: [] })

/**
 * How to ask the service whether a write exists, given the `Idempotency-Key` it was sent with. A `GET` under the same
 * base URL and credentials; `{idempotencyKey}` in the path or a query value stands for the key. Only a record whose
 * `match` field equals the key counts, so a service that ignores the query never confirms anything.
 */
export const Lookup = z.strictObject({
  path: z.string().min(1),
  query: z.record(z.string(), z.string()).default({}),
  /** Dot path to the list of records in the response. Unset when the response is the record. */
  items: z.string().min(1).optional(),
  /** Dot path, in a record, to the key it was created with. */
  match: z.string().min(1),
  /** Dot path, in a record, to what identifies it. */
  reference: z.string().min(1),
  /** Dot path, in a record, to a web link to it. */
  url: z.string().min(1).optional(),
})
export type Lookup = z.infer<typeof Lookup>

/**
 * One restricted HTTP operation. `parameters` is a strict JSON Schema object: the model supplies only these
 * arguments, never a URL, authority or header name.
 */
export const HttpOperation = z.strictObject({
  name: OperationName,
  title: z.string().min(1).optional(),
  description: z.string().min(1),
  method: HttpMethod,
  path: z.string().min(1),
  parameters: z.record(z.string(), z.unknown()).default(emptyObjectSchema),
  /** Explicit argument mapping; omitted keeps the implicit path, query and body rule. */
  bind: z.record(z.string().min(1), Bind).optional(),
  fixed: Fixed,
  response: ResponseSpec,
  /** Optional output schema and selected response paths. */
  output: OutputSpec.optional(),
  risk: Risk,
  /** Untrusted operations may be marked trusted by toolbox maintainers through a change request. */
  trust: Trust.default("untrusted"),
  category: Category.optional(),
  idempotent: z.boolean().optional(),
  /** Lets a write whose answer was lost be confirmed after a restart. */
  lookup: Lookup.optional(),
  examples: z.array(Example).optional(),
  deprecated: z.boolean().optional(),
})
export type HttpOperation = z.infer<typeof HttpOperation>

/** Operations that share a base origin, credential bindings and egress policy. */
export const ApiSource = z.strictObject({
  type: z.literal("api"),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
    .default("api"),
  name: z.string().min(1).max(80).default("API"),
  baseUrl: z.string().min(1),
  credentials: z.array(Credential).default([]),
  /** Author restriction: when set, even an allowed public host must match this list. It never approves internal hosts. */
  allowHosts: z.array(z.string().min(1)).default([]),
  limits: Limits,
  operations: z.array(HttpOperation).default([]),
})
export type ApiSource = z.infer<typeof ApiSource>

/** A stored OpenAPI document: the file-store ID plus the SHA-256 of its UTF-8 bytes. */
export const OpenApiDocument = z.strictObject({
  fileID: Id.File,
  hash: z.string().regex(/^[0-9a-f]{64}$/, "Use the lowercase hex SHA-256 of the document bytes"),
})
export type OpenApiDocument = z.infer<typeof OpenApiDocument>

/** Curation keys an OpenAPI Overlay 1.0 action can set on an operation. */
export const OpenApiOverlayUpdate = z.looseObject({
  "x-xone-include": z.boolean().optional(),
  "x-xone-name": OperationName.optional(),
  "x-xone-risk": Risk.optional(),
  "x-xone-trust": Trust.optional(),
  "x-xone-select": z.array(z.string().min(1)).optional(),
})
export type OpenApiOverlayUpdate = z.infer<typeof OpenApiOverlayUpdate>

/** One OpenAPI Overlay 1.0 action. `update` merges into every node matched by `target`. */
export const OpenApiOverlayAction = z.strictObject({
  target: z.string().min(1),
  update: OpenApiOverlayUpdate.default({}),
})
export type OpenApiOverlayAction = z.infer<typeof OpenApiOverlayAction>

/** An OpenAPI Overlay 1.0 document carrying `x-xone-*` curation for an openapi source. */
export const OpenApiOverlay = z.strictObject({
  overlay: z
    .string()
    .regex(/^1\.0\.\d+$/, "Only OpenAPI Overlay 1.0 is supported")
    .default("1.0.0"),
  info: z.object({ title: z.string().optional(), version: z.string().optional() }).optional(),
  actions: z.array(OpenApiOverlayAction).default([]),
})
export type OpenApiOverlay = z.infer<typeof OpenApiOverlay>

/** A linked OpenAPI document plus the overlay curation that compiles into HTTP operations. */
export const OpenApiSource = z.strictObject({
  type: z.literal("openapi"),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
    .default("openapi"),
  name: z.string().min(1).max(80).default("OpenAPI"),
  baseUrl: z.string().min(1),
  credentials: z.array(Credential).default([]),
  /** Author restriction: when set, even an allowed public host must match this list. It never approves internal hosts. */
  allowHosts: z.array(z.string().min(1)).default([]),
  limits: Limits,
  document: OpenApiDocument,
  overlay: OpenApiOverlay.prefault({}),
  /** Compiled from the document and overlay; refreshed when the source is saved or re-synced. */
  operations: z.array(HttpOperation).default([]),
})
export type OpenApiSource = z.infer<typeof OpenApiSource>

/** Core built-in tools a native toolbox source can offer. Names are fixed because permission rules key on them. */
export const NATIVE_TOOLS = [
  "list_files",
  "read_file",
  "write_file",
  "memory_save",
  "memory_search",
  "memory_forget",
  "memory_update",
  "knowledge_search",
  "knowledge_read",
  "get_current_time",
  "http_fetch",
] as const
export const NativeTool = z.enum(NATIVE_TOOLS)
export type NativeTool = z.infer<typeof NativeTool>

/** Core tool names from before scoped memory replaced the shared notes file, mapped to their replacements. */
const LEGACY_NATIVE_TOOLS: Record<string, string> = {
  save_note: "memory_save",
  read_notes: "memory_search",
}

/** Maps a legacy core tool name to the memory tool that replaced it; other names are returned unchanged. */
export function canonicalToolName(name: string): string {
  return LEGACY_NATIVE_TOOLS[name] ?? name
}

/** Stored native toolbox versions from before scoped memory replaced the shared notes file still name these. */
const LegacyNativeTool = z.enum(["save_note", "read_notes"])
const SelectedNativeTool = z
  .union([NativeTool, LegacyNativeTool])
  .transform((name): NativeTool => canonicalToolName(name) as NativeTool)

/** A toolbox source backed by built-in core tools from @xone/tools. No agent-supplied code or URLs. */
export const NativeSource = z.strictObject({
  type: z.literal("native"),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
    .default("core"),
  name: z.string().min(1).max(80).default("Core tools"),
  tools: z.array(SelectedNativeTool).default([]),
  /** Author restriction for `http_fetch`; never approves internal destinations. */
  allowHosts: z.array(z.string().min(1)).default([]),
})
export type NativeSource = z.infer<typeof NativeSource>

/** The HTTP transport of an MCP server source. `${env:NAME}` may appear in header values, never in the URL. */
export const Http = z.object({
  type: z.literal("http"),
  url: z.url().refine((url) => !url.includes("${env:"), "The URL cannot use ${env:NAME}; put secrets in headers"),
  headers: z.record(z.string(), z.string()).default({}),
})
export type Http = z.infer<typeof Http>

/** An MCP server reached over HTTP, offering all of its tools when `tools` is unset. */
export const McpSource = z.strictObject({
  type: z.literal("mcp"),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits and -")
    .default("mcp"),
  name: z.string().min(1).max(80).default("MCP"),
  transport: Http,
  tools: z.array(z.string().min(1)).optional(),
})
export type McpSource = z.infer<typeof McpSource>

/** Every toolbox source kind the builder can compile. */
export const ToolboxSourceRef = z.discriminatedUnion("type", [ApiSource, OpenApiSource, NativeSource, McpSource])
export type ToolboxSourceRef = z.infer<typeof ToolboxSourceRef>

/** Who can see and use a toolbox: `private` for maintainers only, `org` for everyone who can propose changes. */
export const Visibility = z.enum(["private", "org"])
export type Visibility = z.infer<typeof Visibility>

export const Maintainer = z.object({
  id: Id.User,
  name: z.string(),
})
export type Maintainer = z.infer<typeof Maintainer>

/** Replace a toolbox's maintainers and visibility. */
export const MaintainersInput = z.object({
  maintainers: z.array(Id.User).min(1),
  visibility: Visibility,
})
export type MaintainersInput = z.infer<typeof MaintainersInput>

export const StatusClass = z.enum(["2xx", "3xx", "4xx", "5xx"])
export type StatusClass = z.infer<typeof StatusClass>

/** Exact HTTP status a criterion or saved test may require, from 100 to 599. */
export const StatusCode = z.number().int().min(100).max(599)
export type StatusCode = z.infer<typeof StatusCode>

/** One assertion a saved test case makes about a live or recorded response. */
export const Assertion = z.strictObject({
  /** Status class such as `2xx`, or an exact code such as `200`. */
  status: z.union([StatusClass, StatusCode]).optional(),
  matchesOutputSchema: z.boolean().optional(),
  /** JSON path within the response output; combine with `equals` or `exists`. */
  path: z.string().min(1).optional(),
  equals: z.unknown().optional(),
  exists: z.boolean().optional(),
})
export type Assertion = z.infer<typeof Assertion>

/** One value mapped into a step input or composite output. */
export const Value = z.union([
  z.strictObject({ const: z.unknown() }),
  /** JSONPath subset starting with `$`, such as `$.origin` or `$` for the whole composite input. */
  z.strictObject({ input: z.string().min(1) }),
  /** Path into an earlier step's output; omitted path means the whole output. */
  z.strictObject({ step: z.string().min(1), output: z.string().min(1).optional() }),
  /** HTTP response status of an earlier API/OpenAPI step. Rejected for other source kinds. */
  z.strictObject({ step: z.string().min(1), status: z.literal(true) }),
])
export type Value = z.infer<typeof Value>

export const StepID = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and _")
  .max(32)
export type StepID = z.infer<typeof StepID>

export const CompositeStep = z.strictObject({
  id: StepID,
  /** Local operation/tool name in the same toolbox: API operation, native tool or MCP remote tool name. */
  operation: z.string().min(1),
  description: z.string().min(1).optional(),
  /** Target operation arguments; every key is one argument of `operation`. */
  input: z.record(z.string().min(1), Value).default({}),
  successCriteria: z.array(Assertion).default([]),
})
export type CompositeStep = z.infer<typeof CompositeStep>

const emptyCompositeParameters = () => ({ type: "object", additionalProperties: false, properties: {}, required: [] })

/** A declarative sequence of operations from one toolbox version, compiled into one ordinary tool. */
export const Composite = z.strictObject({
  name: OperationName,
  title: z.string().min(1).optional(),
  description: z.string().min(1),
  parameters: z.record(z.string(), z.unknown()).default(emptyCompositeParameters),
  steps: z.array(CompositeStep).min(1).max(20),
  /** Mapped result object. Omitted returns the last step's output unchanged. */
  output: z.record(z.string().min(1), Value).optional(),
  outputSchema: JsonSchema.Info.optional(),
  /** Whole composite call; each step keeps its source's own timeout. */
  timeoutMs: z.number().int().positive().max(300_000).default(30_000),
  category: Category.optional(),
  examples: z.array(Example).optional(),
  deprecated: z.boolean().optional(),
})
export type Composite = z.infer<typeof Composite>

/** A saved test case: operation arguments plus response assertions. */
export const TestCase = z.strictObject({
  operation: OperationName,
  arguments: z.record(z.string(), z.unknown()).default({}),
  assertions: z.array(Assertion).default([]),
})
export type TestCase = z.infer<typeof TestCase>

export const Spec = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _"),
  description: z.string().default(""),
  category: Category.default("common"),
  /** Tools are named `<prefix>_<operation>`. Immutable after creation because permission rules key on names. */
  prefix: Prefix,
  enabled: z.boolean().default(true),
  /** Auth requirements only; connections supply the values. */
  auth: authSchemes.optional(),
  sources: z.array(ToolboxSourceRef).default([]),
  /** Declarative sequences of operations from this toolbox version, compiled into ordinary tools. */
  composites: z.array(Composite).default([]),
  /** Saved test cases carried with the version. */
  tests: z.array(TestCase).optional(),
})
export type Spec = z.infer<typeof Spec>

/** Create or replace a toolbox draft. The ID comes from the server or the path. */
export const Input = Spec
export type Input = z.infer<typeof Input>

export const Summary = z.object({
  id: Id.Toolbox,
  name: z.string(),
  description: z.string(),
  category: z.string(),
  prefix: z.string(),
  enabled: z.boolean(),
  draftVersion: z.number().int().positive(),
  publishedVersion: z.number().int().positive().nullable(),
  /** Exact semver of the latest published version. */
  semver: SemVer.nullable().default(null),
  /** Integer build number of the latest published version. */
  build: z.number().int().positive().nullable().default(null),
  deprecatedAt: z.string().nullable().default(null),
  yankedAt: z.string().nullable().default(null),
  /** Operations of the latest published version, for the agent picker. */
  publishedOperations: z.array(z.string()).default([]),
  ownerID: Id.User.nullable(),
  ownerName: z.string().nullable(),
  visibility: Visibility.optional(),
  maintainers: z.array(Maintainer).optional(),
  reviewState: ToolboxReview.State.nullable(),
  updatedAt: z.string(),
})
export type Summary = z.infer<typeof Summary>

export const TestRequest = z.object({
  method: HttpMethod,
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.unknown().optional(),
})
export type TestRequest = z.infer<typeof TestRequest>

export const TestResult = z.object({
  passed: z.boolean(),
  /** True when a write or destructive test paused before sending; send the same input with `confirm: true`. */
  confirmationRequired: z.boolean().default(false),
  /** Opaque token bound to this previewed request and draft; required to confirm a write or destructive test. */
  confirmationToken: z.string().min(1).optional(),
  operation: z.string(),
  request: TestRequest,
  output: z.string().optional(),
  error: z.string().optional(),
})
export type TestResult = z.infer<typeof TestResult>

/** The full model-facing definition of one tool, including MCP output schema and annotations when present. */
export const Definition = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.string(), z.unknown()),
  strict: z.boolean(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  annotations: z.record(z.string(), z.unknown()).optional(),
  remoteName: z.string().optional(),
})
export type Definition = z.infer<typeof Definition>

export const TestRecord = z.object({
  id: Id.ToolboxTest,
  toolboxID: Id.Toolbox,
  version: z.number().int().positive(),
  operation: z.string(),
  input: z.record(z.string(), z.unknown()),
  result: TestResult,
  passed: z.boolean(),
  createdAt: z.string(),
})
export type TestRecord = z.infer<typeof TestRecord>

export const TestInput = z.object({
  operation: OperationName,
  arguments: z.record(z.string(), z.unknown()).default({}),
  /** Required to run a write or destructive test. */
  confirm: z.boolean().default(false),
  /** The token returned by the preview; it must match the current draft, operation and arguments. */
  confirmationToken: z.string().min(1).optional(),
})
export type TestInput = z.infer<typeof TestInput>

export const CheckKind = z.enum(["validation", "lint", "test"])
export type CheckKind = z.infer<typeof CheckKind>

export const CheckState = z.enum(["passed", "failed"])
export type CheckState = z.infer<typeof CheckState>

export const LintFinding = z.object({
  severity: z.enum(["error", "warning"]),
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type LintFinding = z.infer<typeof LintFinding>

/** Result of one saved test case run as part of a change request check. */
export const TestCaseResult = z.object({
  index: z.number().int().nonnegative(),
  operation: OperationName,
  passed: z.boolean(),
  confirmationRequired: z.boolean().default(false),
  result: TestResult.optional(),
  error: z.string().optional(),
})
export type TestCaseResult = z.infer<typeof TestCaseResult>

/** One check result for a change request revision: validation, lint or saved test cases. */
export const Check = z.object({
  kind: CheckKind,
  state: CheckState,
  revision: z.number().int().positive(),
  hash: z.string(),
  errors: z.array(FieldError).default([]),
  warnings: z.array(LintFinding).default([]),
  tests: z.array(TestCaseResult).default([]),
  createdAt: z.string(),
})
export type Check = z.infer<typeof Check>

export const Detail = z.object({
  id: Id.Toolbox,
  spec: Spec,
  draftVersion: z.number().int().positive(),
  draftHash: z.string(),
  publishedVersion: z.number().int().positive().nullable(),
  publishedHash: z.string().nullable(),
  publishedAt: z.string().nullable(),
  lastTest: TestRecord.nullable(),
  ownerID: Id.User.nullable(),
  ownerName: z.string().nullable(),
  visibility: Visibility.optional(),
  maintainers: z.array(Maintainer).optional(),
  /** An admin's opt-in to showing this toolbox's MCP apps. Off by default, and not part of any version. */
  apps: McpApp.Settings.optional(),
  /** Apps by tool name, as the draft holds them and as the published version pinned them. */
  draftApps: z.record(z.string(), McpApp.Resource).optional(),
  publishedApps: z.record(z.string(), McpApp.Resource).optional(),
  reviewState: ToolboxReview.State.nullable(),
  review: ToolboxReview.Record.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Detail = z.infer<typeof Detail>

/** A private draft proposed against a published version; approval publishes it. */
export const ChangeRequest = z.object({
  id: Id.ChangeRequest,
  toolboxID: Id.Toolbox,
  baseVersion: z.number().int().positive(),
  revision: z.number().int().positive(),
  state: ToolboxReview.ChangeState,
  title: z.string().default(""),
  description: z.string().default(""),
  spec: Spec,
  hash: z.string(),
  authorID: Id.User,
  authorName: z.string(),
  /** Latest review, bound to `revision`; a newer change request revision means changed since review. */
  review: ToolboxReview.Record.nullable().optional(),
  /** Conflicting fields found when rebasing onto the current published version. */
  conflicts: z.array(FieldError).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ChangeRequest = z.infer<typeof ChangeRequest>

/** Open a change request from a published base version. */
export const OpenChangeInput = z.object({
  baseVersion: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
})
export type OpenChangeInput = z.infer<typeof OpenChangeInput>

/** Edit a change request draft with optimistic compare-and-set on the change request revision. */
export const UpdateChangeInput = Input.extend({
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
})
export type UpdateChangeInput = z.infer<typeof UpdateChangeInput>

/** Run validation, lint and saved tests for a change request revision. */
export const CheckInput = z.object({
  /** Required to run write or destructive saved test cases; read-only cases always run. */
  confirm: z.boolean().default(false),
  /** The token returned by the preview; it must match the current change request revision and cases. */
  confirmationToken: z.string().min(1).optional(),
})
export type CheckInput = z.infer<typeof CheckInput>

/** Fork a visible version into a new toolbox with a new prefix. */
export const ForkInput = z.object({
  version: z.number().int().positive().optional(),
  name: Spec.shape.name,
  prefix: Prefix,
  description: z.string().default(""),
})
export type ForkInput = z.infer<typeof ForkInput>

export const VersionStatus = z.enum(["draft", "published"])
export type VersionStatus = z.infer<typeof VersionStatus>

export const VersionSummary = z.object({
  id: Id.Toolbox,
  version: z.number().int().positive(),
  /** Exact published semver; ranges are rejected. */
  semver: SemVer,
  /** Integer build number kept for stored references and routes. */
  build: z.number().int().positive(),
  status: VersionStatus,
  hash: z.string(),
  note: z.string().nullable(),
  revertedFrom: z.number().int().positive().nullable(),
  deprecatedAt: z.string().nullable(),
  yankedAt: z.string().nullable(),
  createdAt: z.string(),
  publishedAt: z.string().nullable(),
})
export type VersionSummary = z.infer<typeof VersionSummary>

export const Snapshot = z.object({
  toolName: z.string(),
  definition: Definition,
  hash: z.string(),
})
export type Snapshot = z.infer<typeof Snapshot>

/** An agent reference to one toolbox, shown with version history and rollback impact. */
export const Reference = z.object({
  agentID: Id.Agent,
  agentName: z.string(),
  /** The stored build number or version range the agent selects. */
  version: z.union([z.number().int().positive(), VersionRange]),
  tools: z.array(z.string()).default([]),
})
export type Reference = z.infer<typeof Reference>

export const VersionDetail = VersionSummary.extend({
  spec: Spec,
  tools: z.array(Snapshot),
  tests: z.array(TestRecord),
  /** Agents that select this toolbox, with the versions they pin; rollback never changes them. */
  references: z.array(Reference).default([]),
})
export type VersionDetail = z.infer<typeof VersionDetail>

/** Preserved from compilation through catalog, audit and recovery. */
export const ToolPin = z.object({
  toolboxID: Id.Toolbox.optional(),
  toolboxVersion: z.number().int().positive().optional(),
  sourceID: z.string(),
  toolName: z.string(),
  definitionHash: z.string(),
})
export type ToolPin = z.infer<typeof ToolPin>

export const Validation = z.object({
  ok: z.boolean(),
  errors: z.array(FieldError),
  tools: z.array(Snapshot),
})
export type Validation = z.infer<typeof Validation>

/** Re-reads an MCP source from its server into a new draft, optionally compare-and-set. */
export const SyncInput = z.object({
  /** The MCP source to re-read; optional when the toolbox has one MCP source. */
  sourceID: z.string().min(1).optional(),
  expectedDraftVersion: z.number().int().positive().optional(),
  expectedPublishedVersion: z.number().int().positive().nullable().optional(),
})
export type SyncInput = z.infer<typeof SyncInput>

/** One tool snapshot added, removed or changed between two discoveries, identified by definition hash. */
export const SyncChange = z.object({
  toolName: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
})
export type SyncChange = z.infer<typeof SyncChange>

export const SyncDiff = z.object({ tools: z.array(SyncChange) })
export type SyncDiff = z.infer<typeof SyncDiff>

export const SyncResult = z.object({
  detail: Detail,
  diff: SyncDiff,
  /** Tools whose MCP app could not be read. They still work as text. */
  appFailures: z.array(z.object({ toolName: z.string(), reason: z.string() })).optional(),
})
export type SyncResult = z.infer<typeof SyncResult>

/** Which saved MCP source to connect to; optional when the toolbox has one MCP source. */
export const SourceTestInput = z.object({ sourceID: z.string().min(1).optional() })
export type SourceTestInput = z.infer<typeof SourceTestInput>

/** A live MCP connection's tools, without changing the stored draft. */
export const SourceTestResult = z.object({
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
})
export type SourceTestResult = z.infer<typeof SourceTestResult>

/** Create or replace a toolbox draft, optionally only while the stored draft is still at `expectedDraftVersion`. */
export const UpdateInput = Input.extend({
  expectedDraftVersion: z.number().int().positive().optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

export const Bump = z.enum(["major", "minor", "patch"])
export type Bump = z.infer<typeof Bump>

export const DiffChange = z.enum(["added", "removed", "changed"])
export type DiffChange = z.infer<typeof DiffChange>

/** One tool's difference between two versions, why it changed and the bump it requires. */
export const ToolDiff = z.object({
  toolName: z.string(),
  change: DiffChange,
  reasons: z.array(z.string()),
  bump: Bump,
})
export type ToolDiff = z.infer<typeof ToolDiff>

/** Per-tool differences between two toolbox versions and the bump computed from them. */
export const Diff = z.object({
  bump: Bump,
  tools: z.array(ToolDiff),
})
export type Diff = z.infer<typeof Diff>

export const PublishInput = z.object({
  note: z.string().trim().max(500).optional(),
  /** Compare-and-set: refuse with a conflict when the draft has moved past this version. */
  expectedDraftVersion: z.number().int().positive().optional(),
  /** Compare-and-set: refuse with a conflict when another publish or rollback changed this value. */
  expectedPublishedVersion: z.number().int().positive().nullable().optional(),
  /** Raise the computed bump if needed; a lower bump is refused. */
  bump: Bump.optional(),
})
export type PublishInput = z.infer<typeof PublishInput>

export const RollbackInput = z.object({
  version: z.number().int().positive(),
  expectedDraftVersion: z.number().int().positive().optional(),
  expectedPublishedVersion: z.number().int().positive().nullable().optional(),
})
export type RollbackInput = z.infer<typeof RollbackInput>

/** A stale optimistic write: `fields` names what differed and `current` is the latest stored detail. */
export const Conflict = z.object({
  fields: z.array(FieldError),
  current: Detail,
})
export type Conflict = z.infer<typeof Conflict>
