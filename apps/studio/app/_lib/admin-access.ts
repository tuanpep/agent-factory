import type { Workspace } from "@xone/contracts/workspace";

type AdminUser = Pick<Workspace.Me, "role"> &
  Partial<Pick<Workspace.Me, "workspaces" | "workspacesEnforced">>;

const WORKSPACE_PATHS = [
  "/admin/members",
  "/admin/teams",
  "/admin/workspace-secrets",
];

/** Install admins, and workspace admins while isolation is on, may open Admin. */
export function mayUseAdmin(user: AdminUser): boolean {
  if (user.role === "admin") return true;
  if (!user.workspacesEnforced) return false;
  return (user.workspaces ?? []).some((item) => item.role === "admin");
}

/** Workspace admins manage only members, teams and workspace secrets. */
export function mayOpenAdminPath(user: AdminUser, pathname: string): boolean {
  if (!mayUseAdmin(user)) return false;
  if (user.role === "admin") return true;
  if (pathname === "/admin" || pathname === "/admin/") return true;
  return WORKSPACE_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/** The first Admin page this person may open. */
export function adminHome(user: AdminUser): string {
  return user.role === "admin" ? "/admin/users" : "/admin/members";
}
