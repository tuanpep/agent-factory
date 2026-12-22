import { Api } from "@xone/contracts/api";
import type { Audit } from "@xone/contracts/audit";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { Registry } from "@xone/contracts/registry";
import type { z } from "zod";

export const REGISTRY_EDITOR_TABS = [
  "editor",
  "versions",
  "labels",
  "changes",
  "maintainers",
  "test",
  "usage",
] as const;
export type RegistryEditorTab = (typeof REGISTRY_EDITOR_TABS)[number];

/** Unknown or missing `?tab=` values fall back to the editor; only versioned items expose versions, labels and usage. */
export function parseRegistryEditorTab(
  value: string | null | undefined,
  versioned: boolean,
  guardrail = false,
): RegistryEditorTab {
  if (
    versioned &&
    (value === "versions" ||
      value === "labels" ||
      value === "changes" ||
      value === "maintainers" ||
      value === "usage")
  )
    return value;
  if (guardrail && value === "test") return "test";
  return "editor";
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

async function failure(response: Response): Promise<Client.Error> {
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  return new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  );
}

async function request<T>(
  url: string,
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown = (value) => value,
): Promise<T> {
  const response = await fetch(url);
  if (response.ok) return schema.parse(normalize(await response.json()));
  throw await failure(response);
}

async function send<T>(
  route: { method: string; path: string },
  params: Record<string, string>,
  body: unknown,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await fetch(Api.path(route.path, params), {
    method: route.method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return schema.parse(await response.json());
  throw await failure(response);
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

export function fetchRegistryVersions(
  itemID: string,
): Promise<Registry.VersionSummary[]> {
  const route = Api.routes.registry.versions;
  return request(Api.path(route.path, { itemID }), route.response);
}

export function fetchRegistryDiff(
  itemID: string,
  from: number,
  to: number,
): Promise<Registry.Diff> {
  const route = Api.routes.registry.diff;
  return request(
    Api.path(route.path, { itemID, from: String(from), to: String(to) }),
    route.response,
    normalizeDiff,
  );
}

export function fetchRegistryReleases(
  itemID: string,
): Promise<Audit.RegistryRelease[]> {
  const route = Api.routes.registry.releases;
  return request(Api.path(route.path, { itemID }), route.response);
}

/** Publishes the saved draft as the next immutable version. */
export function publishRegistryItem(
  itemID: string,
  input: Registry.PublishInput = {},
): Promise<Registry.Version> {
  const route = Api.routes.registry.publish;
  return send(route, { itemID }, input, route.response);
}

/** Moves a label to a published version; a rollback is the same move to an earlier version. */
export function promoteRegistryLabel(
  itemID: string,
  label: string,
  input: Registry.PromoteInput,
): Promise<Registry.Item> {
  const route = Api.routes.registry.promote;
  return send(route, { itemID, label }, input, route.response);
}

/** Marks a published version deprecated; it stays readable but warns when referenced. */
export function deprecateRegistryVersion(
  itemID: string,
  version: number,
  input: Registry.DeprecateInput = {},
): Promise<Registry.Version> {
  const route = Api.routes.registry.deprecate;
  return send(
    route,
    { itemID, version: String(version) },
    input,
    route.response,
  );
}
