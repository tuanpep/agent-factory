import type { Permission } from "@xone/contracts/permission";

/** One row of the shared rules editor. An empty pattern means the whole tool. */
export type RuleRow = {
  tool: string;
  pattern: string;
  action: Permission.Action;
};

export type RuleError = "tool" | "duplicate";

export type RulesetResult =
  { rules: Permission.Ruleset } | { error: RuleError };

/** Flattens a ruleset into ordered rows, keeping one row per tool/pattern entry. */
export const toRows = (rules: Permission.Ruleset): RuleRow[] =>
  Object.entries(rules).flatMap(([tool, value]) =>
    typeof value === "string"
      ? [{ tool, pattern: "", action: value }]
      : Object.entries(value).map(([pattern, action]) => ({
          tool,
          pattern,
          action,
        })),
  );

/** A readable name for one rule row, falling back to the row's display name. */
export function ruleLabel(row: RuleRow, fallback: string): string {
  const tool = row.tool.trim();
  const pattern = row.pattern.trim();
  if (!tool) return fallback;
  return pattern ? `${tool} (${pattern})` : tool;
}

/**
 * Turns rows of one tool into one ruleset entry, keeping their order: the last
 * matching pattern wins. Empty patterns and `*` both mean every resource.
 */
export function toRuleset(rows: RuleRow[]): RulesetResult {
  const trimmed = rows.map((row) => ({
    ...row,
    tool: row.tool.trim(),
    pattern: row.pattern.trim(),
  }));
  if (trimmed.some((row) => !row.tool)) return { error: "tool" };
  const keys = trimmed.map((row) =>
    JSON.stringify([row.tool, row.pattern || "*"]),
  );
  if (new Set(keys).size < keys.length) return { error: "duplicate" };

  const order: string[] = [];
  const byTool = new Map<string, RuleRow[]>();
  for (const row of trimmed) {
    const list = byTool.get(row.tool);
    if (list) {
      list.push(row);
    } else {
      byTool.set(row.tool, [row]);
      order.push(row.tool);
    }
  }

  const rules = Object.fromEntries(
    order.map((tool) => {
      const list = byTool.get(tool) ?? [];
      const value =
        list.length === 1 && !list[0]?.pattern
          ? list[0]?.action
          : Object.fromEntries(
              list.map((row) => [row.pattern || "*", row.action]),
            );
      return [tool, value];
    }),
  ) as Permission.Ruleset;
  return { rules };
}
