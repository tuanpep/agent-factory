import { isAdmin, type RoleUser } from "./roles";
import { mayBuild } from "./workspace-scope";

export type Maintainer = { id: string; name: string };

/**
 * Admins may change every item; other users only items that list them, and in an isolated workspace only with the
 * builder role or higher.
 */
export function canMaintainItem(
  user: RoleUser,
  maintainers: readonly Maintainer[] | undefined,
): boolean {
  if (isAdmin(user)) return true;
  return (
    mayBuild(user) && (maintainers ?? []).some((entry) => entry.id === user.id)
  );
}

export function maintainerIDs(
  maintainers: readonly Maintainer[] | undefined,
): string[] {
  return (maintainers ?? []).map((entry) => entry.id);
}
