import { isAdmin, type RoleUser } from "./roles";

export type Maintainer = { id: string; name: string };

/** Admins maintain every item; other users maintain only items that list them. */
export function canMaintainItem(
  user: RoleUser,
  maintainers: readonly Maintainer[] | undefined,
): boolean {
  if (isAdmin(user)) return true;
  return (maintainers ?? []).some((entry) => entry.id === user.id);
}

export function maintainerIDs(
  maintainers: readonly Maintainer[] | undefined,
): string[] {
  return (maintainers ?? []).map((entry) => entry.id);
}
