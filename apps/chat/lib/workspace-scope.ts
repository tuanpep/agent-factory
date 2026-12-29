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

const LIST_PATHS = new Set([
  "/api/agents",
  "/api/runs",
  "/api/sessions",
  "/api/search",
  "/api/settings/preferences",
  "/api/knowledge",
]);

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
