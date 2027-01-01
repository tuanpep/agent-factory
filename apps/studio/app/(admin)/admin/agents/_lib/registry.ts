import { AgentRegistry } from "@xone/contracts/agent-registry";

export const FILTERS = AgentRegistry.Filter.options;

export const PAGE_SIZE = 50;

/** Agents named like `search` that every chosen filter picks out, by name. */
export function select(
  items: readonly AgentRegistry.Row[],
  search: string,
  filters: readonly AgentRegistry.Filter[],
  now: Date,
) {
  const text = search.trim().toLowerCase();
  return items
    .filter(
      (row) =>
        row.name.toLowerCase().includes(text) &&
        filters.every((filter) => AgentRegistry.matches(row, filter, now)),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

const COLUMNS = [
  "agentID",
  "name",
  "scope",
  "state",
  "ownerID",
  "ownerName",
  "ownerDisabled",
  "ownerConfirmedAt",
  "tier",
  "lastUsedAt",
  "spendMonth",
  "reviewDue",
  "published",
  "mcp",
  "a2a",
  "schedules",
  "keys",
  "channels",
] as const;

/** One CSV cell. A leading formula character is neutralized, since names are written by people. */
function cell(value: unknown) {
  const text =
    value === null || value === undefined ? "" : String(value).trim();
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function csv(rows: readonly AgentRegistry.Row[]) {
  return [
    COLUMNS.join(","),
    ...rows.map((row) => COLUMNS.map((column) => cell(row[column])).join(",")),
  ].join("\n");
}
