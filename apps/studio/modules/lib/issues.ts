/** Field errors by their dotted path, such as `tools.0.options`. */
export type Issues = Record<string, string>;

export const toIssues = (
  found: { path: PropertyKey[]; message: string }[],
): Issues =>
  Object.fromEntries(
    found.map((issue) => [issue.path.map(String).join("."), issue.message]),
  );

/** The first message at `field` or anywhere below it. */
export const issueAt = (issues: Issues, field: string) =>
  Object.entries(issues).find(
    ([path]) => path === field || path.startsWith(`${field}.`),
  )?.[1];

/** Choices for a reference field. A selected ID with no item stays listed, so it can be removed. */
export function choices(
  items: { id: string; name: string }[],
  selected: string[],
) {
  return [
    ...items.map((item) => ({ value: item.id, label: item.name })),
    ...selected
      .filter((id) => !items.some((item) => item.id === id))
      .map((id) => ({ value: id, label: id })),
  ];
}
