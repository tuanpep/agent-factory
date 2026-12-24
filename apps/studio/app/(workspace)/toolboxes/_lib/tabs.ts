export const TOOLBOX_TABS = [
  "general",
  "auth",
  "sources",
  "operations",
  "test",
  "versions",
  "changes",
  "agents",
  "settings",
] as const;

export type ToolboxTab = (typeof TOOLBOX_TABS)[number];

/** Unknown or missing `?tab=` values fall back to General. */
export function parseToolboxTab(value: string | null | undefined): ToolboxTab {
  return (TOOLBOX_TABS as readonly string[]).includes(value ?? "")
    ? (value as ToolboxTab)
    : "general";
}

/** Validation issue counts for the tabs that own editable fields. */
export function validationTabCounts(
  errors: readonly { path: readonly (string | number)[] }[],
): Partial<Record<ToolboxTab, number>> {
  const counts: Partial<Record<ToolboxTab, number>> = {};
  for (const error of errors) {
    const tab: ToolboxTab =
      error.path[0] === "auth"
        ? "auth"
        : error.path[0] === "tests"
          ? "test"
          : error.path[0] === "sources"
            ? error.path.includes("operations")
              ? "operations"
              : "sources"
            : "general";
    counts[tab] = (counts[tab] ?? 0) + 1;
  }
  return counts;
}
