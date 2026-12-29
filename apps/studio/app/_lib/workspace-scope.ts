import type { Auth } from "@xone/contracts/auth";
import type { Workspace } from "@xone/contracts/workspace";

const KEY = "yellow-duck.workspace";

/** Workspaces from `GET /api/auth/me`. Empty when the response is only the account. */
export function memberships(user: Auth.User): Workspace.MembershipSummary[] {
  const value = (user as Auth.User & { workspaces?: Workspace.MembershipSummary[] }).workspaces;
  return value ?? [];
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

const LIST_PATHS = new Set([
  "/api/agents",
  "/api/agent-specs",
  "/api/toolboxes",
  "/api/registry",
  "/api/registry-items",
  "/api/agents/drafts",
  "/api/knowledge",
  "/api/runs",
  "/api/sessions",
  "/api/search",
  "/api/usage",
  "/api/settings/preferences",
]);

/** Adds the selected workspace to list reads when the caller belongs to more than one. */
export function withWorkspaceQuery(input: RequestInfo | URL): RequestInfo | URL {
  const workspaceID = activeWorkspace();
  if (!workspaceID) return input;
  const href =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(href, typeof window === "undefined" ? "http://local" : window.location.origin);
  if (!LIST_PATHS.has(url.pathname) || url.searchParams.has("workspaceID")) return input;
  url.searchParams.set("workspaceID", workspaceID);
  if (typeof input === "string") return `${url.pathname}${url.search}`;
  if (input instanceof URL) return url;
  return new Request(url, input);
}
