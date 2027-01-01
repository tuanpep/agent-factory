import type { Workspace } from "@xone/contracts/workspace";

type AdminUser = Pick<Workspace.Me, "role"> &
  Partial<Pick<Workspace.Me, "approver" | "workspaces" | "workspacesEnforced">>;

const WORKSPACE_PATHS = [
  "/admin/members",
  "/admin/teams",
  "/admin/workspace-secrets",
];

const APPROVER_PATHS = ["/admin/approvals"];

function isApprover(user: AdminUser): boolean {
  return user.approver === true;
}

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/** Install admins, approvers, and workspace admins while isolation is on, may open Admin. */
export function mayUseAdmin(user: AdminUser): boolean {
  if (user.role === "admin" || isApprover(user)) return true;
  if (!user.workspacesEnforced) return false;
  return (user.workspaces ?? []).some((item) => item.role === "admin");
}

/** Workspace admins manage only members, teams and workspace secrets. Approvers decide reviews. */
export function mayOpenAdminPath(user: AdminUser, pathname: string): boolean {
  if (!mayUseAdmin(user)) return false;
  if (user.role === "admin") return true;
  if (pathname === "/admin" || pathname === "/admin/") return true;
  if (isApprover(user) && matches(pathname, APPROVER_PATHS)) return true;
  if (
    user.workspacesEnforced &&
    (user.workspaces ?? []).some((item) => item.role === "admin")
  ) {
    return matches(pathname, WORKSPACE_PATHS);
  }
  return false;
}

/** The first Admin page this person may open. */
export function adminHome(user: AdminUser): string {
  if (user.role === "admin") return "/admin/users";
  if (isApprover(user)) return "/admin/approvals";
  return "/admin/members";
}
