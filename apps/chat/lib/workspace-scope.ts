import { Workspace } from "@xone/contracts/workspace";

const KEY = "yellow-duck.workspace";

export function activeWorkspace(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.localStorage.getItem(KEY) ?? undefined;
}

export function setActiveWorkspace(workspaceID: string | undefined) {
  if (typeof window === "undefined") return;
  if (workspaceID) window.localStorage.setItem(KEY, workspaceID);
  else window.localStorage.removeItem(KEY);
}

export function settleWorkspace(
  me: Workspace.Me,
): Workspace.MembershipSummary[] {
  const workspaces = Workspace.offered(me);
  setActiveWorkspace(Workspace.selection(workspaces, activeWorkspace()));
  return workspaces;
}

/** Whether the role in the current workspace allows writing its resources. */
export function mayBuild(me: Workspace.Me): boolean {
  return Workspace.mayBuild(me, activeWorkspace());
}

const LIST_PATHS = new Set([
  "/api/agents",
  "/api/runs",
  "/api/sessions",
  "/api/search",
  "/api/settings/preferences",
  "/api/knowledge",
  "/api/knowledge/search",
  "/api/knowledge/preview",
  "/api/artifacts",
  "/api/waits",
  "/api/inbox",
  "/api/inbox/count",
  "/api/permissions",
  "/api/permissions/rules",
  "/api/connections",
]);

function urlOf(input: RequestInfo | URL) {
  const href =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  return new URL(href, window.location.origin);
}

export function isWorkspaceScoped(input: RequestInfo | URL): boolean {
  return typeof window !== "undefined" && LIST_PATHS.has(urlOf(input).pathname);
}

export function withWorkspaceQuery(
  input: RequestInfo | URL,
): RequestInfo | URL {
  const workspaceID = activeWorkspace();
  if (!workspaceID || !isWorkspaceScoped(input)) return input;
  const url = urlOf(input);
  if (url.searchParams.has("workspaceID")) return input;
  url.searchParams.set("workspaceID", workspaceID);
  if (typeof input === "string") return `${url.pathname}${url.search}`;
  if (input instanceof URL) return url;
  return new Request(url, input);
}
