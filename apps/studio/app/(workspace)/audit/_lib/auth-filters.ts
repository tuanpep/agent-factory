import { Audit } from "@xone/contracts/audit";

import type { Issues } from "@/app/_lib/issues";
import { readParam } from "@/app/_lib/list-search";

export const AUTH_FILTER_KEYS = [
  "user",
  "type",
  "from",
  "to",
  "limit",
] as const;

export type AuthFilterKey = (typeof AUTH_FILTER_KEYS)[number];

export type AuthFilterDraft = Record<AuthFilterKey, string>;

export const AUTH_TYPES = Audit.AuthType.options;

export type ValidatedAuthFilters = {
  /** Valid, normalized values; invalid or empty fields stay blank. */
  filters: AuthFilterDraft;
  /** Contracts query built only from valid non-empty fields. */
  query: Audit.AuthQuery;
  /** Validation messages by field name. */
  issues: Issues;
};

export const emptyAuthFilters = (): AuthFilterDraft => ({
  user: "",
  type: "",
  from: "",
  to: "",
  limit: "",
});

/** Validate auth audit filter values once through the contracts query schema. */
export function validateAuthFilters(
  input: Partial<Record<AuthFilterKey, string | null | undefined>>,
): ValidatedAuthFilters {
  const filters = emptyAuthFilters();
  const valid: Record<string, string> = {};
  const issues: Issues = {};

  for (const key of AUTH_FILTER_KEYS) {
    const raw = input[key]?.trim() ?? "";
    if (raw === "") continue;
    const parsed = Audit.AuthQuery.safeParse({ [key]: raw });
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

  return { filters, query: Audit.AuthQuery.parse(valid), issues };
}

/** Read only known auth audit filters from the URL; invalid and unknown values are ignored. */
export function authFiltersFromParams(
  params: URLSearchParams,
): ValidatedAuthFilters {
  const input: Partial<Record<AuthFilterKey, string | undefined>> = {};
  for (const key of AUTH_FILTER_KEYS) input[key] = readParam(params, key);
  return validateAuthFilters(input);
}

/** Canonical query string for a validated auth audit query. */
export function authQueryString(query: Audit.AuthQuery): string {
  const params = new URLSearchParams();
  for (const key of AUTH_FILTER_KEYS) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

/** Serialize only valid, non-empty draft filters into a canonical query string. */
export function authFilterQueryString(filters: AuthFilterDraft): string {
  return authQueryString(validateAuthFilters(filters).query);
}

/** A timestamped file name for the downloaded auth audit JSON. */
export function authExportFilename(generatedAt: string): string {
  const stamp =
    generatedAt.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "export";
  return `auth-audit-${stamp}.json`;
}

export function authRowKey(record: Audit.AuthRecord): string {
  return `${record.seq}:${record.time}:${record.type}`;
}
