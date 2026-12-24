import { Api } from "@xone/contracts/api";
import { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { Registry } from "@xone/contracts/registry";
import type { z } from "zod";

import { toIssues, type Issues } from "@/app/_lib/issues";

export const AGENT_EDITOR_TABS = [
  "editor",
  "tests",
  "test",
  "versions",
  "changes",
  "maintainers",
  "scores",
  "triggers",
  "memory",
  "effective",
  "comparison",
  "runs",
] as const;
export type AgentEditorTab = (typeof AGENT_EDITOR_TABS)[number];

/** Unknown or missing `?tab=` values fall back to the editor; new agents have no history yet. */
export function parseAgentEditorTab(
  value: string | null | undefined,
  versioned: boolean,
): AgentEditorTab {
  return versioned && value !== null && value !== undefined
    ? (AGENT_EDITOR_TABS.find((tab) => tab === value) ?? "editor")
    : "editor";
}

/** The latest two versions, or the only version twice when there is just one. */
export function defaultVersionPair(
  versions: readonly { version: number }[],
): { from: number; to: number } | undefined {
  const last = versions.at(-1);
  if (!last) return undefined;
  const previous = versions.at(-2) ?? last;
  return { from: previous.version, to: last.version };
}

/** Text shown in one side of the diff for a stored field value. */
export function diffValueText(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value, null, 2) ?? String(value);
}

export function formatHistoryDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

async function request<T>(
  url: string,
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown = (value) => value,
  init?: RequestInit,
): Promise<T> {
  const response =
    init === undefined ? await fetch(url) : await fetch(url, init);
  if (response.ok) return schema.parse(normalize(await response.json()));
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  );
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** Server diffs omit `before`/`after` keys for added or removed fields; restore them as undefined. */
function normalizeDiff(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const fields = (value as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return value;
  return {
    ...value,
    fields: fields.map((field) => {
      if (field === null || typeof field !== "object" || Array.isArray(field)) {
        return field;
      }
      const { path, before, after } = field as Record<string, unknown>;
      return { path, before, after };
    }),
  };
}

export function fetchAgentVersions(
  agentID: string,
): Promise<AgentSpec.VersionSummary[]> {
  const route = Api.routes.agent.versions;
  return request(Api.path(route.path, { agentID }), route.response);
}

export function fetchAgentDiff(
  agentID: string,
  from: number,
  to: number,
): Promise<Registry.Diff> {
  const route = Api.routes.agent.diff;
  return request(
    Api.path(route.path, { agentID, from: String(from), to: String(to) }),
    route.response,
    normalizeDiff,
  );
}

/** The editable draft with its revision, labels and compile errors. */
export function fetchAgentDraft(agentID: string): Promise<AgentSpec.Draft> {
  const route = Api.routes.agent.draft;
  return request(Api.path(route.path, { agentID }), route.response);
}

/** Saves the draft without publishing a version, optionally while it is still at `expectedRevision`. */
export function saveAgentDraft(
  agentID: string,
  input: AgentSpec.Input,
  expectedRevision?: number,
): Promise<AgentSpec.Draft> {
  const route = Api.routes.agent.saveDraft;
  const fields = Object.fromEntries(
    Object.entries(input).filter(([key]) => key !== "changelog"),
  );
  return request(
    Api.path(route.path, { agentID }),
    route.response,
    undefined,
    jsonInit(route.method, {
      ...fields,
      ...(expectedRevision === undefined ? {} : { expectedRevision }),
    }),
  );
}

/** Publishes the saved draft as a new immutable version. */
export function publishAgent(
  agentID: string,
  input: AgentSpec.PublishInput,
): Promise<AgentSpec.Version> {
  const route = Api.routes.agent.publish;
  return request(
    Api.path(route.path, { agentID }),
    route.response,
    undefined,
    jsonInit(route.method, input),
  );
}

/** Moves one label to a published version (promote or roll back). */
export function promoteAgent(
  agentID: string,
  label: string,
  input: AgentSpec.PromoteInput,
): Promise<AgentSpec.LabelTarget> {
  const route = Api.routes.agent.promote;
  return request(
    Api.path(route.path, { agentID, label }),
    route.response,
    undefined,
    jsonInit(route.method, input),
  );
}

/** Validates the publish form with the contracts schema. */
export function publishInput(
  changelog: string,
  expectedDraftRevision?: number,
): { input: AgentSpec.PublishInput } | { issues: Issues } {
  const parsed = AgentSpec.PublishInput.safeParse({
    ...(changelog.trim() ? { changelog: changelog.trim() } : {}),
    ...(expectedDraftRevision === undefined ? {} : { expectedDraftRevision }),
  });
  if (parsed.success) return { input: parsed.data };
  return { issues: toIssues(parsed.error.issues) };
}

/** Validates a promote/rollback form with the contracts schemas. */
export function promoteInput(
  label: string,
  version: number,
  reason: string,
  expectedVersion?: number | null,
): { label: string; input: AgentSpec.PromoteInput } | { issues: Issues } {
  const parsedLabel = AgentSpec.Label.safeParse(label.trim());
  const parsed = AgentSpec.PromoteInput.safeParse({
    version,
    ...(reason.trim() ? { reason: reason.trim() } : {}),
    ...(expectedVersion === undefined ? {} : { expectedVersion }),
  });
  const issues: Issues = {};
  if (!parsedLabel.success) {
    issues.label = parsedLabel.error.issues[0]?.message ?? "Invalid label";
  }
  if (!parsed.success) Object.assign(issues, toIssues(parsed.error.issues));
  if (parsedLabel.success && parsed.success) {
    return { label: parsedLabel.data, input: parsed.data };
  }
  return { issues };
}

/** The hash of the newest published version, following the `latest` label when present. */
export function latestPublishedHash(
  versions: readonly AgentSpec.VersionSummary[],
  labels?: Record<string, number>,
): string | undefined {
  const latest = labels?.latest;
  const entry =
    latest === undefined
      ? undefined
      : versions.find((version) => version.version === latest);
  return (entry ?? versions.at(-1))?.hash;
}

/** Whether the saved draft differs from the newest published version. */
export function hasUnpublishedChanges(
  draftHash: string | undefined,
  versions: readonly AgentSpec.VersionSummary[] | undefined,
  labels?: Record<string, number>,
): boolean {
  if (draftHash === undefined || versions === undefined) return false;
  if (versions.length === 0) return true;
  return latestPublishedHash(versions, labels) !== draftHash;
}
