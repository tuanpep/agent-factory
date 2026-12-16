/** Shapes a mocked GET /api/sessions response like the server's page object. */
export function sessionPage<T>(
  items: T[],
  counts?: { active: number; archived: number },
) {
  const archived = items.filter(
    (item) => (item as { archived?: boolean }).archived === true,
  ).length;
  return {
    items,
    total: items.length,
    counts: counts ?? { active: items.length - archived, archived },
  };
}
