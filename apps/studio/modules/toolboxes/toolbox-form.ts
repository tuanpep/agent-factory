import { Toolbox } from "@xone/contracts/toolbox";

import { type Issues, toIssues } from "../lib/issues";

export type CredentialDraft = {
  secret: string;
  header: string;
  prefix: string;
  host: string;
  scheme: "http" | "https";
};

export type OperationDraft = {
  name: string;
  description: string;
  method: Toolbox.HttpMethod;
  path: string;
  /** Strict JSON Schema object text. */
  parameters: string;
  /** JSON object of fixed query strings. */
  fixedQuery: string;
  /** Comma or newline separated top-level response fields. */
  select: string;
  maxBytes: number | string;
  risk: Toolbox.Risk;
  category: string;
};

export type ToolboxDraft = {
  name: string;
  description: string;
  category: string;
  prefix: string;
  enabled: boolean;
  sourceType: "api" | "native";
  sourceID: string;
  sourceName: string;
  nativeTools: Toolbox.NativeTool[];
  baseUrl: string;
  allowHosts: string;
  credentials: CredentialDraft[];
  timeoutMs: number | string;
  maxRequestBytes: number | string;
  maxResponseBytes: number | string;
  maxRedirects: number | string;
  retries: number | string;
  rateLimitPerMinute: number | string;
  operations: OperationDraft[];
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
  description: "Look up one item by its ID.",
  method: "GET",
  path: "/items/{id}",
  parameters: defaultParameters,
  fixedQuery: "{}",
  select: "",
  maxBytes: "",
  risk: "read",
  category: "",
});

export const emptyDraft = (): ToolboxDraft => ({
  name: "",
  description: "",
  category: "common",
  prefix: "",
  enabled: true,
  sourceType: "api",
  sourceID: "api",
  sourceName: "API",
  nativeTools: [],
  baseUrl: "https://",
  allowHosts: "",
  credentials: [],
  timeoutMs: 10_000,
  maxRequestBytes: 64 * 1024,
  maxResponseBytes: 20_000,
  maxRedirects: 5,
  retries: 0,
  rateLimitPerMinute: 60,
  operations: [emptyOperation()],
});

export function toDraft(spec: Toolbox.Spec): ToolboxDraft {
  const source = spec.sources[0];
  const native = source?.type === "native" ? source : undefined;
  const api = source?.type === "api" ? source : undefined;
  return {
    name: spec.name,
    description: spec.description,
    category: spec.category,
    prefix: spec.prefix,
    enabled: spec.enabled,
    sourceType: native ? "native" : "api",
    sourceID: source?.id ?? "api",
    sourceName: source?.name ?? "API",
    nativeTools: native?.tools ?? [],
    baseUrl: api?.baseUrl ?? "",
    allowHosts: source?.allowHosts.join(", ") ?? "",
    credentials: (api?.credentials ?? []).map((credential) => ({
      ...credential,
    })),
    timeoutMs: api?.limits.timeoutMs ?? 10_000,
    maxRequestBytes: api?.limits.maxRequestBytes ?? 64 * 1024,
    maxResponseBytes: api?.limits.maxResponseBytes ?? 20_000,
    maxRedirects: api?.limits.maxRedirects ?? 5,
    retries: api?.limits.retries ?? 0,
    rateLimitPerMinute: api?.limits.rateLimitPerMinute ?? 60,
    operations: (api?.operations ?? []).map((operation) => ({
      name: operation.name,
      description: operation.description,
      method: operation.method,
      path: operation.path,
      parameters: JSON.stringify(operation.parameters, null, 2),
      fixedQuery: JSON.stringify(operation.fixed.query, null, 2),
      select: operation.response.select?.join(", ") ?? "",
      maxBytes: operation.response.maxBytes ?? "",
      risk: operation.risk,
      category: operation.category ?? "",
    })),
  };
}

/** The form row for an operation imported from an OpenAPI document. */
export function importedOperation(operation: Toolbox.HttpOperation): OperationDraft {
  return {
    name: operation.name,
    description: operation.description,
    method: operation.method,
    path: operation.path,
    parameters: JSON.stringify(operation.parameters, null, 2),
    fixedQuery: JSON.stringify(operation.fixed.query, null, 2),
    select: operation.response.select?.join(", ") ?? "",
    maxBytes: operation.response.maxBytes ?? "",
    risk: operation.risk,
    category: operation.category ?? "",
  };
}

/** The API body, or what is wrong with the form. */
export function toInput(
  draft: ToolboxDraft,
): { input: Toolbox.Input } | { issues: Issues } {
  const local: Issues = {};
  const source =
    draft.sourceType === "native"
      ? {
          type: "native" as const,
          id: draft.sourceID || "core",
          name: draft.sourceName,
          tools: draft.nativeTools,
          allowHosts: splitList(draft.allowHosts),
        }
      : apiSource(draft, local);
  const parsed = Toolbox.Input.safeParse({
    name: draft.name,
    description: draft.description,
    category: draft.category || "common",
    prefix: draft.prefix,
    enabled: draft.enabled,
    sources: [source],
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

function apiSource(draft: ToolboxDraft, local: Issues) {
  const operations = draft.operations.map((operation, index) => {
    const parameters = parseObject(
      operation.parameters,
      `sources.0.operations.${index}.parameters`,
      local,
    );
    const fixedQuery = parseObject(
      operation.fixedQuery,
      `sources.0.operations.${index}.fixed.query`,
      local,
    );
    const select = splitList(operation.select.replaceAll("\n", ","));
    const maxBytes = numberOrUndefined(operation.maxBytes);
    return {
      name: operation.name,
      description: operation.description,
      method: operation.method,
      path: operation.path,
      ...(parameters === undefined ? {} : { parameters }),
      fixed: { query: toStringRecord(fixedQuery) },
      response: {
        ...(select.length ? { select } : {}),
        ...(maxBytes === undefined ? {} : { maxBytes }),
      },
      risk: operation.risk,
      ...(operation.category.trim() ? { category: operation.category.trim() } : {}),
    };
  });
  return {
    type: "api" as const,
    id: draft.sourceID || "api",
    name: draft.sourceName,
    baseUrl: draft.baseUrl,
    credentials: draft.credentials.map((credential) => ({
      secret: credential.secret,
      header: credential.header,
      prefix: credential.prefix,
      host: credential.host,
      scheme: credential.scheme,
    })),
    allowHosts: splitList(draft.allowHosts),
    limits: compactNumbers({
      timeoutMs: numberOrUndefined(draft.timeoutMs),
      maxRequestBytes: numberOrUndefined(draft.maxRequestBytes),
      maxResponseBytes: numberOrUndefined(draft.maxResponseBytes),
      maxRedirects: numberOrUndefined(draft.maxRedirects),
      retries: numberOrUndefined(draft.retries),
      rateLimitPerMinute: numberOrUndefined(draft.rateLimitPerMinute),
    }),
    operations,
  };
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

/** Reads the typed conflict payload from a failed client request, or undefined for other failures. */
export function conflictFromFailure(cause: unknown): Toolbox.Conflict | undefined {
  if (!cause || typeof cause !== "object") return undefined;
  const candidate = cause as { fields?: unknown; current?: unknown };
  if (!Array.isArray(candidate.fields) || candidate.current === undefined)
    return undefined;
  const parsed = Toolbox.Conflict.safeParse({
    fields: candidate.fields,
    current: candidate.current,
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

function numberOrUndefined(value: number | string) {
  return value === "" ? undefined : Number(value);
}

function compactNumbers(input: Record<string, number | undefined>) {
  return Object.fromEntries(
    Object.entries(input).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}

function splitList(text: string) {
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
