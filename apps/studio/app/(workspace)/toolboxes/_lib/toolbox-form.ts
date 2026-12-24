import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";

import { conflictOf } from "@/app/_lib/errors";
import { type Issues, toIssues } from "@/app/_lib/issues";

export type CredentialDraft = {
  secret: string;
  header: string;
  prefix: string;
  host: string;
  scheme: "http" | "https";
};

export type BindRowDraft = {
  argument: string;
  location: Toolbox.BindLocation;
  /** Wire name when it differs from the argument, such as a header name. */
  name: string;
  /** JSON pointer inside the body. */
  pointer: string;
  style: "default" | Toolbox.BindStyle;
  explode: "default" | "true" | "false";
};

export type OperationDraft = {
  name: string;
  title: string;
  description: string;
  method: Toolbox.HttpMethod;
  path: string;
  /** Strict JSON Schema object text. */
  parameters: string;
  /** Explicit argument bindings. Empty keeps the implicit path, query and body rule. */
  bind: BindRowDraft[];
  /** JSON object of fixed query strings. */
  fixedQuery: string;
  /** Comma or newline separated top-level response fields. */
  select: string;
  maxBytes: number | string;
  /** Strict JSON Schema object text for the output schema. */
  outputSchema: string;
  /** Comma or newline separated response selection paths such as items[*].sku. */
  outputSelect: string;
  /** JSON array of `{ arguments }` examples. */
  examples: string;
  idempotent: boolean | undefined;
  /** Has no field in the editor, so it is kept as it was stored. */
  lookup?: Toolbox.Lookup;
  deprecated: boolean | undefined;
  risk: Toolbox.Risk;
  category: string;
};

export type LimitsDraft = {
  timeoutMs: number | string;
  maxRequestBytes: number | string;
  maxResponseBytes: number | string;
  maxRedirects: number | string;
  retries: number | string;
  rateLimitPerMinute: number | string;
};

export type ApiSourceDraft = LimitsDraft & {
  type: "api";
  id: string;
  name: string;
  baseUrl: string;
  allowHosts: string[];
  credentials: CredentialDraft[];
  operations: OperationDraft[];
};

export type OpenApiSourceDraft = LimitsDraft & {
  type: "openapi";
  id: string;
  name: string;
  baseUrl: string;
  allowHosts: string[];
  credentials: CredentialDraft[];
  document: Toolbox.OpenApiDocument;
  overlay: Toolbox.OpenApiOverlay;
  operations: OperationDraft[];
};

export type NativeSourceDraft = {
  type: "native";
  id: string;
  name: string;
  tools: Toolbox.NativeTool[];
  allowHosts: string[];
};

export type HeaderRow = { key: string; value: string };

export type McpSourceDraft = {
  type: "mcp";
  id: string;
  name: string;
  url: string;
  headers: HeaderRow[];
  /** Undefined offers every tool the server lists. */
  tools?: string[];
};

export type SourceDraft =
  ApiSourceDraft | OpenApiSourceDraft | NativeSourceDraft | McpSourceDraft;

export type AuthSchemeDraft = {
  id: string;
  type: Toolbox.AuthType;
  hosts: string[];
  scheme: Toolbox.TransportScheme;
  /** apiKey placement and parameter name; ignored for other auth types. */
  in: "header" | "query";
  name: string;
  /** OAuth fields; ignored for non-OAuth auth types. */
  flow: Toolbox.OAuthFlow;
  authorizationUrl: string;
  tokenUrl: string;
  scopes: string[];
};

export type ToolboxDraft = {
  name: string;
  description: string;
  category: string;
  prefix: string;
  enabled: boolean;
  auth: AuthSchemeDraft[];
  sources: SourceDraft[];
  /** Undefined keeps the field absent so untouched drafts round-trip unchanged. */
  tests?: Toolbox.TestCase[];
};

const defaultParameters = JSON.stringify(
  {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "string", description: "Item ID" } },
  },
  null,
  2,
);

export const emptyOperation = (): OperationDraft => ({
  name: "get_item",
  title: "",
  description: "Look up one item by its ID.",
  method: "GET",
  path: "/items/{id}",
  parameters: defaultParameters,
  bind: [],
  fixedQuery: "{}",
  select: "",
  maxBytes: "",
  outputSchema: "",
  outputSelect: "",
  examples: "",
  idempotent: undefined,
  deprecated: undefined,
  risk: "read",
  category: "",
});

/** A fresh operation with a name not already used in the same source. */
export function newOperation(
  existing: readonly OperationDraft[] = [],
): OperationDraft {
  const base = emptyOperation();
  const names = new Set(existing.map((operation) => operation.name));
  if (!names.has(base.name)) return base;
  let index = 2;
  while (names.has(`${base.name}_${index}`)) index += 1;
  return { ...base, name: `${base.name}_${index}` };
}

export const emptyCredential = (): CredentialDraft => ({
  secret: "",
  header: "Authorization",
  prefix: "Bearer ",
  host: "",
  scheme: "https",
});

function uniqueAuthID(existing: readonly string[], base: string): string {
  if (!existing.includes(base)) return base;
  let index = 2;
  while (existing.includes(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

export const emptyAuthScheme = (
  existingIDs: readonly string[] = [],
): AuthSchemeDraft => ({
  id: uniqueAuthID(existingIDs, "api_key"),
  type: "apiKey",
  hosts: [],
  scheme: "https",
  in: "header",
  name: "X-Api-Key",
  flow: "authorizationCode",
  authorizationUrl: "",
  tokenUrl: "",
  scopes: [],
});

function toAuthSchemeDraft(scheme: Toolbox.AuthScheme): AuthSchemeDraft {
  const common = {
    id: scheme.id,
    type: scheme.type,
    hosts: [...scheme.hosts],
    scheme: scheme.scheme,
  };
  if (scheme.type === "apiKey")
    return {
      ...common,
      in: scheme.in,
      name: scheme.name,
      flow: "authorizationCode",
      authorizationUrl: "",
      tokenUrl: "",
      scopes: [],
    };
  if (scheme.type === "oauth2")
    return {
      ...common,
      in: "header",
      name: "",
      flow: scheme.flow,
      authorizationUrl: scheme.authorizationUrl ?? "",
      tokenUrl: scheme.tokenUrl,
      scopes: [...scheme.scopes],
    };
  return {
    ...common,
    in: "header",
    name: "",
    flow: "authorizationCode",
    authorizationUrl: "",
    tokenUrl: "",
    scopes: [],
  };
}

function authSchemeInput(scheme: AuthSchemeDraft) {
  const common = {
    id: scheme.id,
    hosts: [...scheme.hosts],
    scheme: scheme.scheme,
  };
  if (scheme.type === "apiKey")
    return {
      ...common,
      type: "apiKey" as const,
      in: scheme.in,
      name: scheme.name,
    };
  if (scheme.type === "oauth2")
    return {
      ...common,
      type: "oauth2" as const,
      flow: scheme.flow,
      ...(scheme.flow === "authorizationCode"
        ? { authorizationUrl: scheme.authorizationUrl }
        : {}),
      tokenUrl: scheme.tokenUrl,
      scopes: [...scheme.scopes],
    };
  return { ...common, type: scheme.type };
}

export type ApiSourceEntry = { index: number; source: ApiSourceDraft };

export type OperationSourceEntry = {
  index: number;
  source: ApiSourceDraft | OpenApiSourceDraft;
};

export type ApiOperationEntry = ApiSourceEntry & {
  operationIndex: number;
  operation: OperationDraft;
};

/** Indexed API sources in draft order, keeping each source's original position for issue paths. */
export function apiSourceEntries(
  sources: readonly SourceDraft[],
): ApiSourceEntry[] {
  return sources.flatMap((source, index) =>
    source.type === "api" ? [{ index, source }] : [],
  );
}

/** Indexed HTTP sources (hand-written API and compiled OpenAPI) in draft order. */
export function operationSourceEntries(
  sources: readonly SourceDraft[],
): OperationSourceEntry[] {
  return sources.flatMap((source, index) =>
    source.type === "api" || source.type === "openapi"
      ? [{ index, source }]
      : [],
  );
}

/** Every operation of every API source, with its source and operation indexes. */
export function apiOperationEntries(
  sources: readonly SourceDraft[],
): ApiOperationEntry[] {
  return apiSourceEntries(sources).flatMap(({ index, source }) =>
    source.operations.map((operation, operationIndex) => ({
      index,
      source,
      operationIndex,
      operation,
    })),
  );
}

function uniqueSourceID(existing: string[], base: string): string {
  if (!existing.includes(base)) return base;
  let index = 2;
  while (existing.includes(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function newApiSource(existingIDs: string[] = []): ApiSourceDraft {
  return {
    type: "api",
    id: uniqueSourceID(existingIDs, "api"),
    name: "API",
    baseUrl: "https://",
    allowHosts: [],
    credentials: [],
    timeoutMs: 10_000,
    maxRequestBytes: 64 * 1024,
    maxResponseBytes: 20_000,
    maxRedirects: 5,
    retries: 0,
    rateLimitPerMinute: 60,
    operations: [emptyOperation()],
  };
}

export function newNativeSource(existingIDs: string[] = []): NativeSourceDraft {
  return {
    type: "native",
    id: uniqueSourceID(existingIDs, "core"),
    name: "Core tools",
    tools: [],
    allowHosts: [],
  };
}

export function newMcpSource(existingIDs: string[] = []): McpSourceDraft {
  return {
    type: "mcp",
    id: uniqueSourceID(existingIDs, "mcp"),
    name: "MCP",
    url: "https://",
    headers: [],
  };
}

export const emptyDraft = (): ToolboxDraft => ({
  name: "",
  description: "",
  category: "common",
  prefix: "",
  enabled: true,
  auth: [],
  sources: [newApiSource()],
});

/** Draft binding rows for one operation's explicit `bind` map. */
export function bindRows(
  bind: Record<string, Toolbox.Bind> | undefined,
): BindRowDraft[] {
  return Object.entries(bind ?? {}).map(([argument, value]) => {
    if (typeof value === "string") {
      return {
        argument,
        location: value,
        name: "",
        pointer: "",
        style: "default",
        explode: "default",
      };
    }
    return {
      argument,
      location: value.in,
      name: value.name ?? "",
      pointer: value.pointer ?? "",
      style: value.style ?? "default",
      explode:
        value.explode === undefined
          ? "default"
          : String(value.explode) === "true"
            ? "true"
            : "false",
    };
  });
}

/** The `bind` map for draft rows; blank arguments are ignored. */
export function bindRecord(
  rows: readonly BindRowDraft[] | undefined,
): Record<string, Toolbox.Bind> {
  const record: Record<string, Toolbox.Bind> = {};
  for (const row of rows ?? []) {
    const argument = row.argument.trim();
    if (!argument) continue;
    const name = row.name.trim();
    const pointer = row.pointer.trim();
    const hasTarget =
      Boolean(name) ||
      Boolean(pointer) ||
      row.style !== "default" ||
      row.explode !== "default";
    if (!hasTarget) {
      record[argument] = row.location;
      continue;
    }
    record[argument] = {
      in: row.location,
      ...(name ? { name } : {}),
      ...(pointer ? { pointer } : {}),
      ...(row.style === "default" ? {} : { style: row.style }),
      ...(row.explode === "default" ? {} : { explode: row.explode === "true" }),
    };
  }
  return record;
}

function toOperationDraft(operation: Toolbox.HttpOperation): OperationDraft {
  return {
    name: operation.name,
    title: operation.title ?? "",
    description: operation.description,
    method: operation.method,
    path: operation.path,
    parameters: JSON.stringify(operation.parameters, null, 2),
    bind: bindRows(operation.bind),
    fixedQuery: JSON.stringify(operation.fixed.query, null, 2),
    select: operation.response.select?.join(", ") ?? "",
    maxBytes: operation.response.maxBytes ?? "",
    outputSchema:
      operation.output?.schema === undefined
        ? ""
        : JSON.stringify(operation.output.schema, null, 2),
    outputSelect: operation.output?.select?.join(", ") ?? "",
    examples:
      operation.examples === undefined
        ? ""
        : JSON.stringify(operation.examples, null, 2),
    idempotent: operation.idempotent,
    ...(operation.lookup === undefined
      ? {}
      : { lookup: structuredClone(operation.lookup) }),
    deprecated: operation.deprecated,
    risk: operation.risk,
    category: operation.category ?? "",
  };
}

export function toDraft(spec: Toolbox.Spec): ToolboxDraft {
  return {
    name: spec.name,
    description: spec.description,
    category: spec.category,
    prefix: spec.prefix,
    enabled: spec.enabled,
    auth: (spec.auth ?? []).map(toAuthSchemeDraft),
    ...(spec.tests === undefined
      ? {}
      : { tests: spec.tests.map((test) => structuredClone(test)) }),
    sources: spec.sources.map((source): SourceDraft => {
      if (source.type === "native") {
        return {
          type: "native",
          id: source.id,
          name: source.name,
          tools: [...source.tools],
          allowHosts: [...source.allowHosts],
        };
      }
      if (source.type === "mcp") {
        return {
          type: "mcp",
          id: source.id,
          name: source.name,
          url: source.transport.url,
          headers: Object.entries(source.transport.headers).map(
            ([key, value]) => ({ key, value }),
          ),
          ...(source.tools === undefined ? {} : { tools: [...source.tools] }),
        };
      }
      const common = {
        id: source.id,
        name: source.name,
        baseUrl: source.baseUrl,
        allowHosts: [...source.allowHosts],
        credentials: source.credentials.map((credential) => ({
          ...credential,
        })),
        timeoutMs: source.limits.timeoutMs,
        maxRequestBytes: source.limits.maxRequestBytes,
        maxResponseBytes: source.limits.maxResponseBytes,
        maxRedirects: source.limits.maxRedirects,
        retries: source.limits.retries,
        rateLimitPerMinute: source.limits.rateLimitPerMinute,
        operations: source.operations.map(toOperationDraft),
      };
      if (source.type === "openapi") {
        return {
          ...common,
          type: "openapi",
          document: { ...source.document },
          overlay: {
            ...source.overlay,
            actions: source.overlay.actions.map((action) => ({
              ...action,
              update: { ...action.update },
            })),
          },
        };
      }
      return { ...common, type: "api" };
    }),
  };
}

/** The form row for an operation imported from an OpenAPI document. */
export function importedOperation(
  operation: Toolbox.HttpOperation,
): OperationDraft {
  return toOperationDraft(operation);
}

/** Applies server-compiled OpenAPI operations and overlay back into the draft after a save. */
export function mergeSavedOpenApi(
  draft: ToolboxDraft,
  savedSpec: Toolbox.Spec,
): ToolboxDraft {
  const saved = toDraft(savedSpec);
  return {
    ...draft,
    sources: draft.sources.map((source, index) => {
      const savedSource = saved.sources[index];
      if (source.type !== "openapi" || savedSource?.type !== "openapi") {
        return source;
      }
      return {
        ...source,
        document: savedSource.document,
        overlay: savedSource.overlay,
        operations: savedSource.operations,
      };
    }),
  };
}

/** The API body, or what is wrong with the form. */
export function toInput(
  draft: ToolboxDraft,
): { input: Toolbox.Input } | { issues: Issues } {
  const local: Issues = {};
  const sources = draft.sources.map((source, index) => {
    if (source.type === "native") return nativeSourceInput(source);
    if (source.type === "mcp") return mcpSourceInput(source, index, local);
    return apiSourceInput(source, index, local);
  });
  const parsed = Toolbox.Input.safeParse({
    name: draft.name,
    description: draft.description,
    category: draft.category || "common",
    prefix: draft.prefix,
    enabled: draft.enabled,
    ...(draft.auth.length ? { auth: draft.auth.map(authSchemeInput) } : {}),
    ...(draft.tests === undefined ? {} : { tests: draft.tests }),
    sources,
  });
  if (parsed.success && !Object.keys(local).length)
    return { input: parsed.data };
  return {
    issues: {
      ...(parsed.success ? {} : toIssues(parsed.error.issues)),
      ...local,
    },
  };
}

function nativeSourceInput(source: NativeSourceDraft) {
  return {
    type: "native" as const,
    id: source.id,
    name: source.name,
    tools: [...source.tools],
    allowHosts: [...source.allowHosts],
  };
}

/** Header rows as a map; a row with a value but no name is an issue, blank rows are ignored. */
export function headersFromRows(
  rows: readonly HeaderRow[],
): { headers: Record<string, string> } | { error: "emptyKey" | "duplicate" } {
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    if (!key) {
      if (row.value.trim() !== "") return { error: "emptyKey" };
      continue;
    }
    const lower = key.toLowerCase();
    if (seen.has(lower)) return { error: "duplicate" };
    seen.add(lower);
    entries.push([key, row.value]);
  }
  return { headers: Object.fromEntries(entries) };
}

export function headerEnvReferences(headers: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const value of Object.values(headers)) {
    for (const match of value.matchAll(new RegExp(Registry.ENV_REFERENCE))) {
      if (match[1]) names.add(match[1]);
    }
  }
  return [...names];
}

export function disallowedEnvReferences(
  headers: Record<string, string>,
  allowEnv: readonly string[],
): string[] {
  const allowed = new Set(allowEnv);
  return headerEnvReferences(headers).filter((name) => !allowed.has(name));
}

function mcpSourceInput(source: McpSourceDraft, index: number, local: Issues) {
  const headers = headersFromRows(source.headers);
  if ("error" in headers) {
    local[`sources.${index}.transport.headers`] =
      headers.error === "emptyKey"
        ? "Every header needs a name."
        : "Two headers have the same name.";
  }
  return {
    type: "mcp" as const,
    id: source.id,
    name: source.name,
    transport: {
      type: "http" as const,
      url: source.url,
      headers: "headers" in headers ? headers.headers : {},
    },
    ...(source.tools === undefined ? {} : { tools: [...source.tools] }),
  };
}

function outputSpecInput(operation: OperationDraft, at: string, local: Issues) {
  const select = splitList(operation.outputSelect ?? "");
  let schema: Record<string, unknown> | undefined;
  const schemaText = operation.outputSchema ?? "";
  if (schemaText.trim()) {
    const parsed = parseJsonText(schemaText);
    if (!parsed.ok) local[`${at}.output.schema`] = "Enter a JSON object.";
    else if (!isPlainObject(parsed.value))
      local[`${at}.output.schema`] = "Enter a JSON object.";
    else schema = parsed.value;
  }
  if (schema === undefined && select.length === 0) return undefined;
  return {
    ...(schema === undefined ? {} : { schema }),
    ...(select.length ? { select } : {}),
  };
}

function examplesInput(
  operation: OperationDraft,
  at: string,
  local: Issues,
): unknown {
  const text = operation.examples ?? "";
  if (!text.trim()) return undefined;
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    local[`${at}.examples`] = "Enter valid JSON.";
    return undefined;
  }
  return parsed.value;
}

function operationInput(operation: OperationDraft, at: string, local: Issues) {
  const parameters = parseObject(
    operation.parameters,
    `${at}.parameters`,
    local,
  );
  const fixedQuery = parseObject(
    operation.fixedQuery,
    `${at}.fixed.query`,
    local,
  );
  const select = splitList(operation.select ?? "");
  const maxBytes = numberOrUndefined(operation.maxBytes);
  const bind = bindRecord(operation.bind);
  const output = outputSpecInput(operation, at, local);
  const examples = examplesInput(operation, at, local);
  const title = (operation.title ?? "").trim();
  return {
    name: operation.name,
    ...(title ? { title } : {}),
    description: operation.description,
    method: operation.method,
    path: operation.path,
    ...(parameters === undefined ? {} : { parameters }),
    ...(Object.keys(bind).length ? { bind } : {}),
    fixed: { query: toStringRecord(fixedQuery) },
    response: {
      ...(select.length ? { select } : {}),
      ...(maxBytes === undefined ? {} : { maxBytes }),
    },
    ...(output === undefined ? {} : { output }),
    risk: operation.risk,
    ...(operation.category.trim()
      ? { category: operation.category.trim() }
      : {}),
    ...(operation.idempotent === undefined
      ? {}
      : { idempotent: operation.idempotent }),
    ...(operation.lookup === undefined ? {} : { lookup: operation.lookup }),
    ...(operation.deprecated === undefined
      ? {}
      : { deprecated: operation.deprecated }),
    ...(examples === undefined ? {} : { examples }),
  };
}

function apiSourceInput(
  source: ApiSourceDraft | OpenApiSourceDraft,
  index: number,
  local: Issues,
) {
  const operations = source.operations.map((operation, operationIndex) =>
    operationInput(
      operation,
      `sources.${index}.operations.${operationIndex}`,
      local,
    ),
  );
  const common = {
    id: source.id,
    name: source.name,
    baseUrl: source.baseUrl,
    credentials: source.credentials.map((credential) => ({
      secret: credential.secret,
      header: credential.header,
      prefix: credential.prefix,
      host: credential.host,
      scheme: credential.scheme,
    })),
    allowHosts: [...source.allowHosts],
    limits: compactNumbers({
      timeoutMs: numberOrUndefined(source.timeoutMs),
      maxRequestBytes: numberOrUndefined(source.maxRequestBytes),
      maxResponseBytes: numberOrUndefined(source.maxResponseBytes),
      maxRedirects: numberOrUndefined(source.maxRedirects),
      retries: numberOrUndefined(source.retries),
      rateLimitPerMinute: numberOrUndefined(source.rateLimitPerMinute),
    }),
    operations,
  };
  if (source.type === "openapi") {
    return {
      type: "openapi" as const,
      ...common,
      document: source.document,
      overlay: source.overlay,
    };
  }
  return { type: "api" as const, ...common };
}

export type ExpectedVersions = {
  draftVersion: number | undefined;
  publishedVersion: number | null;
};

/** A draft save advances the draft expectation but keeps the published version the user loaded. */
export function afterDraftSave(
  current: ExpectedVersions,
  saved: Toolbox.Detail,
): ExpectedVersions {
  return {
    draftVersion: saved.draftVersion,
    publishedVersion: current.publishedVersion,
  };
}

/** A publish or rollback advances both authoritative expectations from its response. */
export function afterPublishedChange(
  _current: ExpectedVersions,
  saved: Toolbox.Detail,
): ExpectedVersions {
  return {
    draftVersion: saved.draftVersion,
    publishedVersion: saved.publishedVersion,
  };
}

/** Reads the typed conflict payload from a failed 409 request, or undefined for other failures. */
export function conflictFromFailure(
  cause: unknown,
): Toolbox.Conflict | undefined {
  const info = conflictOf(cause);
  if (!info) return undefined;
  const parsed = Toolbox.Conflict.safeParse({
    fields: info.fields,
    current: info.current,
  });
  return parsed.success ? parsed.data : undefined;
}

/** The default permission action shown for an operation's risk. */
export const permissionDefault = (risk: Toolbox.Risk) =>
  risk === "read" ? "allow" : "ask";

/** Changes whenever any draft field, selected operation or test argument changes, invalidating a preview. */
export function testFingerprint(
  draft: ToolboxDraft,
  operation: string,
  argumentsText: string,
) {
  return JSON.stringify({
    draft,
    operation,
    arguments: argumentsText.trim(),
  });
}

export type OperationSelection = { source: number; operation: number };

/** Parses `?op=<sourceIndex>:<operationIndex>`; malformed values select the fallback operation. */
export function parseOperationSelection(
  value: string | null | undefined,
): OperationSelection | undefined {
  if (!value) return undefined;
  const match = /^(\d+):(\d+)$/.exec(value);
  if (!match) return undefined;
  const source = Number(match[1]);
  const operation = Number(match[2]);
  if (!Number.isSafeInteger(source) || !Number.isSafeInteger(operation)) {
    return undefined;
  }
  return { source, operation };
}

export function formatOperationSelection(
  selection: OperationSelection,
): string {
  return `${selection.source}:${selection.operation}`;
}

/** Parses operation JSON text, preserving a readable error code for the UI. */
export function parseJsonText(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: "json" } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: "json" };
  }
}

export type ParameterRow = {
  name: string;
  type: "string" | "number" | "integer" | "boolean";
  required: boolean;
  description: string;
};

const PARAMETER_TYPES = ["string", "number", "integer", "boolean"] as const;
const SCHEMA_TOP_KEYS = new Set([
  "type",
  "properties",
  "required",
  "additionalProperties",
  "description",
]);
const SCHEMA_PROPERTY_KEYS = new Set(["type", "description"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isParameterType(value: unknown): value is ParameterRow["type"] {
  return (PARAMETER_TYPES as readonly unknown[]).includes(value);
}

/**
 * Flat parameter rows when the schema is a strict object of primitive properties;
 * undefined when the schema needs Advanced JSON editing.
 */
export function flatParameters(value: unknown): ParameterRow[] | undefined {
  if (value === undefined) return [];
  if (!isPlainObject(value)) return undefined;
  if (Object.keys(value).some((key) => !SCHEMA_TOP_KEYS.has(key))) {
    return undefined;
  }
  if (value.type !== undefined && value.type !== "object") return undefined;
  if (
    value.description !== undefined &&
    typeof value.description !== "string"
  ) {
    return undefined;
  }
  if (
    value.additionalProperties !== undefined &&
    typeof value.additionalProperties !== "boolean"
  ) {
    return undefined;
  }
  if (
    value.required !== undefined &&
    (!Array.isArray(value.required) ||
      !value.required.every((item) => typeof item === "string"))
  ) {
    return undefined;
  }
  const required = new Set(
    Array.isArray(value.required)
      ? value.required.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  );
  if (value.properties === undefined) return [];
  if (!isPlainObject(value.properties)) return undefined;
  const rows: ParameterRow[] = [];
  for (const [name, raw] of Object.entries(value.properties)) {
    if (!isPlainObject(raw)) return undefined;
    if (Object.keys(raw).some((key) => !SCHEMA_PROPERTY_KEYS.has(key))) {
      return undefined;
    }
    if (raw.type !== undefined && !isParameterType(raw.type)) return undefined;
    if (raw.description !== undefined && typeof raw.description !== "string") {
      return undefined;
    }
    rows.push({
      name,
      type: isParameterType(raw.type) ? raw.type : "string",
      required: required.has(name),
      description: typeof raw.description === "string" ? raw.description : "",
    });
  }
  return rows;
}

/** Fixed query rows when the JSON text is an object of string values; undefined for JSON fallback. */
export function fixedQueryPairs(
  text: string,
): { key: string; value: string }[] | undefined {
  if (!text.trim()) return [];
  const parsed = parseJsonText(text);
  if (!parsed.ok || !isPlainObject(parsed.value)) return undefined;
  const entries = Object.entries(parsed.value);
  if (entries.some(([, value]) => typeof value !== "string")) return undefined;
  return entries.map(([key, value]) => ({ key, value: value as string }));
}

export function fixedQueryText(
  pairs: readonly { key: string; value: string }[],
): string {
  const query: Record<string, string> = {};
  for (const row of pairs) {
    const key = row.key.trim();
    if (!key) continue;
    query[key] = row.value;
  }
  return JSON.stringify(query, null, 2);
}

/** Starting form values for structured test arguments: booleans default to false. */
export function initialTestInputs(
  params: readonly ParameterRow[],
): Record<string, string> {
  return Object.fromEntries(
    params.map((param) => [
      param.name,
      param.type === "boolean" ? "false" : "",
    ]),
  );
}

/** Converts structured argument inputs to typed JSON values; issue values are translation codes. */
export function argumentsFromForm(
  params: readonly ParameterRow[],
  inputs: Record<string, string>,
): { arguments: Record<string, unknown> } | { issues: Issues } {
  const issues: Issues = {};
  const args: Record<string, unknown> = {};
  for (const param of params) {
    const raw = inputs[param.name] ?? "";
    if (param.type === "boolean") {
      if (raw === "") {
        if (param.required) issues[param.name] = "required";
      } else if (raw === "true" || raw === "false") {
        args[param.name] = raw === "true";
      } else {
        issues[param.name] = "boolean";
      }
      continue;
    }
    if (raw.trim() === "") {
      if (param.required) issues[param.name] = "required";
      continue;
    }
    if (param.type === "string") {
      args[param.name] = raw;
      continue;
    }
    const number = Number(raw);
    if (!Number.isFinite(number)) {
      issues[param.name] = "number";
      continue;
    }
    if (param.type === "integer" && !Number.isInteger(number)) {
      issues[param.name] = "integer";
      continue;
    }
    args[param.name] = number;
  }
  return Object.keys(issues).length ? { issues } : { arguments: args };
}

/** Parses JSON-mode test arguments; an empty field is the empty argument object. */
export function parseTestArguments(
  text: string,
): { arguments: Record<string, unknown> } | { error: "json" | "object" } {
  if (!text.trim()) return { arguments: {} };
  const parsed = parseJsonText(text);
  if (!parsed.ok) return { error: "json" };
  if (!isPlainObject(parsed.value)) return { error: "object" };
  return { arguments: parsed.value };
}

/** Issues belonging to one operation, with the path prefix removed for inline field errors. */
export function operationIssues(
  issues: Issues,
  sourceIndex: number,
  operationIndex: number,
): Issues {
  const prefix = `sources.${sourceIndex}.operations.${operationIndex}`;
  const result: Issues = {};
  for (const [path, message] of Object.entries(issues)) {
    if (path === prefix) result[""] = message;
    else if (path.startsWith(`${prefix}.`)) {
      result[path.slice(prefix.length + 1)] = message;
    }
  }
  return result;
}

export function hasOperationIssues(
  issues: Issues,
  sourceIndex: number,
  operationIndex: number,
): boolean {
  return (
    Object.keys(operationIssues(issues, sourceIndex, operationIndex)).length > 0
  );
}

/** Only the issues under `sources.<n>.operations` for the Operations tab summary. */
export function operationIssuesOnly(issues: Issues): Issues {
  return Object.fromEntries(
    Object.entries(issues).filter(([path]) =>
      /^sources\.\d+\.operations(?:\.|$)/.test(path),
    ),
  );
}

function numberOrUndefined(value: number | string) {
  if (typeof value === "string" && value.trim() === "") return undefined;
  return Number(value);
}

function compactNumbers(input: Record<string, number | undefined>) {
  return Object.fromEntries(
    Object.entries(input).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}

export function splitList(text: string) {
  return text
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseObject(
  text: string,
  path: string,
  issues: Issues,
): Record<string, unknown> | undefined {
  if (!text.trim()) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // Fall through to the issue below.
  }
  issues[path] = "Enter a JSON object.";
  return undefined;
}

function toStringRecord(value: Record<string, unknown> | undefined) {
  if (!value) return {};
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, String(item)]),
  );
}
