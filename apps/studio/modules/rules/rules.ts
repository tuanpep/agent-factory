import type { Permission } from "@xone/contracts/permission";

/** One line of the rules editor. An empty pattern means the whole tool. */
export type RuleRow = {
  tool: string;
  pattern: string;
  action: Permission.Action;
};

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

/** Rows of one tool become one entry, keeping their order: the last matching pattern wins. */
export function toRuleset(
  rows: RuleRow[],
): { rules: Permission.Ruleset } | { error: "tool" | "duplicate" } {
  const trimmed = rows.map((row) => ({
    ...row,
    tool: row.tool.trim(),
    pattern: row.pattern.trim(),
  }));
  if (trimmed.some((row) => !row.tool)) return { error: "tool" };
  const keys = trimmed.map((row) => `${row.tool}\n${row.pattern || "*"}`);
  if (new Set(keys).size < keys.length) return { error: "duplicate" };

  const byTool = Object.groupBy(trimmed, (row) => row.tool);
  return {
    rules: Object.fromEntries(
      Object.entries(byTool).map(([tool, list = []]) => [
        tool,
        list.length === 1 && !list[0].pattern
          ? list[0].action
          : Object.fromEntries(
              list.map((row) => [row.pattern || "*", row.action]),
            ),
      ]),
    ),
  };
}
