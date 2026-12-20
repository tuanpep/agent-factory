import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { Registry } from "@xone/contracts/registry";
import type { z } from "zod";

export const REGISTRY_EDITOR_TABS = ["editor", "versions", "test"] as const;
export type RegistryEditorTab = (typeof REGISTRY_EDITOR_TABS)[number];

/** Unknown or missing `?tab=` values fall back to the editor; only versioned items expose versions. */
export function parseRegistryEditorTab(
  value: string | null | undefined,
  versioned: boolean,
  guardrail = false,
): RegistryEditorTab {
  if (versioned && value === "versions") return "versions";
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

async function request<T>(
  url: string,
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown = (value) => value,
): Promise<T> {
  const response = await fetch(url);
  if (response.ok) return schema.parse(normalize(await response.json()));
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
  );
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
