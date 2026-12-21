import { Audit } from "@xone/contracts/audit";

import type { Issues } from "@/app/_lib/issues";
import { readParam } from "@/app/_lib/list-search";

export const CONFIG_FILTER_KEYS = [
  "actor",
  "target",
  "type",
  "from",
  "to",
  "limit",
] as const;

export type ConfigFilterKey = (typeof CONFIG_FILTER_KEYS)[number];

export type ConfigFilterDraft = Record<ConfigFilterKey, string>;

export const CONFIG_TYPES = Audit.ConfigType.options;

export type ValidatedConfigFilters = {
  /** Valid, normalized values; invalid or empty fields stay blank. */
  filters: ConfigFilterDraft;
  /** Contracts query built only from valid non-empty fields. */
  query: Audit.ConfigQuery;
  /** Validation messages by field name. */
  issues: Issues;
};

export const emptyConfigFilters = (): ConfigFilterDraft => ({
  actor: "",
  target: "",
  type: "",
  from: "",
  to: "",
  limit: "",
});

/** Validate configuration audit filter values once through the contracts query schema. */
export function validateConfigFilters(
  input: Partial<Record<ConfigFilterKey, string | null | undefined>>,
): ValidatedConfigFilters {
  const filters = emptyConfigFilters();
  const valid: Record<string, string> = {};
  const issues: Issues = {};

  for (const key of CONFIG_FILTER_KEYS) {
    const raw = input[key]?.trim() ?? "";
    if (raw === "") continue;
    const parsed = Audit.ConfigQuery.safeParse({ [key]: raw });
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

  return { filters, query: Audit.ConfigQuery.parse(valid), issues };
}

/** Read only known configuration audit filters from the URL; invalid and unknown values are ignored. */
export function configFiltersFromParams(
  params: URLSearchParams,
): ValidatedConfigFilters {
  const input: Partial<Record<ConfigFilterKey, string | undefined>> = {};
  for (const key of CONFIG_FILTER_KEYS) input[key] = readParam(params, key);
  return validateConfigFilters(input);
}

/** Canonical query string for a validated configuration audit query. */
export function configQueryString(query: Audit.ConfigQuery): string {
  const params = new URLSearchParams();
  for (const key of CONFIG_FILTER_KEYS) {
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  return params.toString();
}

/** Serialize only valid, non-empty draft filters into a canonical query string. */
export function configFilterQueryString(filters: ConfigFilterDraft): string {
  return configQueryString(validateConfigFilters(filters).query);
}

/** A timestamped file name for the downloaded configuration audit JSON. */
export function configExportFilename(generatedAt: string): string {
  const stamp =
    generatedAt.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "export";
  return `config-audit-${stamp}.json`;
}

export function configRowKey(record: Audit.ConfigRecord): string {
  return `${record.seq}:${record.time}:${record.type}`;
}

/** Translation key without the leading `config.` namespace. */
export function configTypeKey(type: Audit.ConfigType): string {
  return type.replace(/^config\./, "");
}
