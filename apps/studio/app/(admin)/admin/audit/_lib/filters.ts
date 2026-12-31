import { Audit } from "@xone/contracts/audit";

import type { Issues } from "@/app/_lib/issues";
import { readParam } from "@/app/_lib/list-search";

export const FILTER_KEYS = [
  "from",
  "to",
  "toolboxID",
  "runID",
  "origin",
  "limit",
] as const;

export type FilterKey = (typeof FILTER_KEYS)[number];

export type FilterDraft = Record<FilterKey, string>;

export type ValidatedFilters = {
  /** Valid, normalized values; invalid or empty fields stay blank. */
  filters: FilterDraft;
  /** Contracts query built only from valid non-empty fields. */
  query: Audit.Query;
  /** Validation messages by field name. */
  issues: Issues;
};

export const emptyFilters = (): FilterDraft => ({
  from: "",
  to: "",
  toolboxID: "",
  runID: "",
  origin: "",
  limit: "",
});

/** Validate audit filter values once through the contracts query schema. */
export function validateFilters(
  input: Partial<Record<FilterKey, string | null | undefined>>,
): ValidatedFilters {
  const filters = emptyFilters();
  const valid: Record<string, string> = {};
  const issues: Issues = {};

  for (const key of FILTER_KEYS) {
    const raw = input[key]?.trim() ?? "";
    if (raw === "") continue;
    const parsed = Audit.Query.safeParse({ [key]: raw });
    if (!parsed.success) {
      issues[key] = parsed.error.issues[0]?.message ?? "Invalid value";
      continue;
    }
    const value = parsed.data[key];
    if (value === undefined) continue;
    const canonical = String(value);
    filters[key] = canonical;
    valid[key] = canonical;
  }

  return { filters, query: Audit.Query.parse(valid), issues };
}

/** Read only known audit filters from the URL; invalid and unknown values are ignored. */
export function filtersFromParams(params: URLSearchParams): ValidatedFilters {
  const input: Partial<Record<FilterKey, string | undefined>> = {};
  for (const key of FILTER_KEYS) input[key] = readParam(params, key);
  return validateFilters(input);
}

/** Canonical query string for a validated audit query. */
export function queryString(query: Audit.Query): string {
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

/** Serialize only valid, non-empty draft filters into a canonical query string. */
export function filterQueryString(filters: FilterDraft): string {
  return queryString(validateFilters(filters).query);
}

/** A timestamped file name for the downloaded audit JSON. */
export function exportFilename(generatedAt: string): string {
  const stamp =
    generatedAt.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "export";
  return `toolbox-audit-${stamp}.json`;
}

export function formatToolboxCall(
  call: Pick<Audit.Call, "toolboxID" | "toolboxVersion">,
): string {
  if (!call.toolboxID) return "—";
  return call.toolboxVersion === undefined
    ? call.toolboxID
    : `${call.toolboxID} v${call.toolboxVersion}`;
}

export function formatDefinitionHash(
  call: Pick<Audit.Call, "definitionHash">,
): string {
  return call.definitionHash ?? "—";
}

export function formatTargets(targets: readonly string[]): string {
  return targets.length > 0 ? targets.join(", ") : "—";
}

export function formatDuration(durationMs: number): string {
  return `${durationMs} ms`;
}

export function callRowKey(
  call: Pick<Audit.Call, "runID" | "seq" | "callID">,
): string {
  return `${call.runID}:${call.seq}:${call.callID}`;
}
