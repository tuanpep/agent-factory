import type { Auth } from "@xone/contracts/auth";
import { Workspace } from "@xone/contracts/workspace";

const KEY = "yellow-duck.workspace";

/** Workspaces from `GET /api/auth/me`. Empty while workspace isolation is off. */
export function memberships(user: Auth.User): Workspace.MembershipSummary[] {
  return Workspace.offered(user);
}

/** The workspace Studio lists are limited to. Empty means the server default for this account. */
export function activeWorkspace(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.localStorage.getItem(KEY) ?? undefined;
}

export function setActiveWorkspace(workspaceID: string | undefined) {
  if (typeof window === "undefined") return;
  if (workspaceID) window.localStorage.setItem(KEY, workspaceID);
  else window.localStorage.removeItem(KEY);
}

/** Settles the stored workspace against the signed-in account. Runs before any catalog request. */
export function settleWorkspace(user: Auth.User) {
  setActiveWorkspace(Workspace.selection(memberships(user), activeWorkspace()));
}

/** The workspace whose members, teams and secrets Studio manages. */
export function currentMembership(
  user: Auth.User,
): Workspace.MembershipSummary | undefined {
  const workspaces = memberships(user);
  const stored = activeWorkspace();
  return workspaces.find((item) => item.id === stored) ?? workspaces[0];
}

/** Install admins author anywhere; with isolation on, so do builders of the current workspace. */
export function canAuthor(user: Auth.User): boolean {
  return Workspace.canAuthor(user, currentMembership(user)?.role);
}

/** Someone who builds on a workspace role rather than as an admin: what they publish waits for another person. */
export function isBuilder(user: Auth.User): boolean {
  return (
    user.role !== "admin" && memberships(user).length > 0 && canAuthor(user)
  );
}

/**
 * Whether the role in the current workspace allows writing resources or proposing changes. Always true while
 * isolation is off, so the owner and maintainer rules that call it decide alone.
 */
export function mayBuild(user: Pick<Auth.User, "role">): boolean {
  return Workspace.mayBuild(user, activeWorkspace());
}

const SCOPED_PATHS = new Set([
  "/api/agents",
  "/api/agent-specs",
  "/api/agents/drafts",
  "/api/agents/suggest",
  "/api/agents/import",
  "/api/toolboxes",
  "/api/toolboxes/import",
  "/api/toolbox-reviews",
  "/api/catalog/tools",
  "/api/catalog/categories",
  "/api/marketplace/custom",
  "/api/registry",
  "/api/registry-items",
  "/api/registry/import",
  "/api/categories",
  "/api/knowledge",
  "/api/knowledge/search",
  "/api/knowledge/preview",
  "/api/artifacts",
  "/api/waits",
  "/api/permissions",
  "/api/permissions/rules",
  "/api/connections",
  "/api/channels",
  "/api/runs",
  "/api/sessions",
  "/api/search",
  "/api/usage",
  "/api/settings/preferences",
]);

const SCOPED_PATTERNS = [
  /^\/api\/marketplace\/[^/]+\/add$/,
  /^\/api\/toolboxes\/[^/]+\/fork$/,
];

/** Adds the selected workspace to list and create requests. */
export function withWorkspaceQuery(
  input: RequestInfo | URL,
): RequestInfo | URL {
  const workspaceID = activeWorkspace();
  if (!workspaceID) return input;
  const href =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const url = new URL(href, window.location.origin);
  const scoped =
    SCOPED_PATHS.has(url.pathname) ||
    SCOPED_PATTERNS.some((pattern) => pattern.test(url.pathname));
  if (!scoped || url.searchParams.has("workspaceID")) return input;
  url.searchParams.set("workspaceID", workspaceID);
  if (typeof input === "string") return `${url.pathname}${url.search}`;
  if (input instanceof URL) return url;
  return new Request(url, input);
}

/** Switches workspace with a full load, so no list from the previous one survives. */
export function openWorkspace(workspaceID: string, path?: string) {
  setActiveWorkspace(workspaceID);
  if (path) window.location.assign(new URL(path, window.location.origin));
  else window.location.reload();
}
