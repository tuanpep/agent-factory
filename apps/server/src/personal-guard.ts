export * as PersonalGuard from "./personal-guard"

import type { Builder } from "@xone/builder/builder"
import { Access } from "@xone/builder/access"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"

import { Policy } from "./auth/policy"

/** What an admin may do with someone else's personal agent: see that it exists, stop it or cut an endpoint, and open it on record. */
export const ADMIN_ROUTES: ReadonlySet<string> = new Set([
  "agent.record",
  "agent.suspendRecord",
  "agent.liftRecord",
  "agent.shutdownRecord",
  "agent.handOverRecord",
  "agent.exposureRecord",
  "agent.personalDefinition",
])

type Resource = "agentID" | "sessionID" | "runID" | "waitID"

export const FRESH: Record<Resource, () => string> = {
  agentID: Id.agent,
  sessionID: () => Id.create("session"),
  runID: () => Id.create("run"),
  waitID: () => Id.create("wait"),
}

/**
 * The resources a route names in its path, by what they are. A session or run ID means something else under `auth.`
 * and `agentTest.`, and a permission request is a wait.
 */
export function resources(key: string, params: Record<string, string>): [Resource, string][] {
  const [group] = key.split(".")
  return Object.entries(params).flatMap(([name, value]): [Resource, string][] => {
    if (name === "agentID") return [["agentID", value]]
    if (name === "sessionID" && group === "session") return [["sessionID", value]]
    if (name === "runID" && group === "run") return [["runID", value]]
    if (name === "waitID" || (name === "requestID" && group === "permission")) return [["waitID", value]]
    return []
  })
}

export function paramsOf(key: string, pathname: string): Record<string, string> {
  const [group, name] = key.split(".") as [keyof typeof Api.routes, string]
  const template = (Api.routes[group] as Record<string, { path: string }>)[name]!.path.split("/")
  const given = pathname.split("/")
  return Object.fromEntries(
    template.flatMap((part, index) =>
      part.startsWith(":") ? [[part.slice(1), decodeURIComponent(given[index] ?? "")]] : [],
    ),
  )
}

/** The agent a resource belongs to, and for a run or conversation whose it is and when it began. */
async function ownerOf(app: Builder.Info, resource: Resource, id: string, actor: Auth.Actor) {
  if (resource === "agentID") return { agentID: id }
  if (resource === "sessionID") return app.engine.getSession(id)
  const runID =
    resource === "runID" ? id : (await app.engine.getWait(id, { id: actor.id, admin: Access.isAdmin(actor) }))?.runID
  return runID === undefined ? undefined : app.engine.store.get(runID)
}

/**
 * The request to answer instead, when the path names someone else's personal agent, or a session, run or wait of one:
 * the same request for an ID that does not exist, so the two cannot be told apart. `restore` puts the asked ID back
 * into an answer that repeats it.
 */
export async function substitute(app: Builder.Info, request: Request, actor: () => Auth.Actor) {
  if (!app.personalAgents.any()) return undefined
  const url = new URL(request.url)
  const route = Policy.match(request.method, url.pathname)
  if (!route || route.policy === "public") return undefined
  const named = resources(route.key, paramsOf(route.key, url.pathname))
  for (const [resource, id] of named) {
    const caller = actor()
    const found = await ownerOf(app, resource, id, caller)
    const agentID = found?.agentID
    if (found === undefined || !agentID) continue
    const sealed = resource !== "agentID" && app.personalAgents.sealedRun(found, caller.id)
    if (!sealed && !app.personalAgents.hidden(agentID, caller.id)) continue
    if (!sealed && ADMIN_ROUTES.has(route.key) && Access.isAdmin(caller)) continue
    return swap(request, url, id, FRESH[resource]())
  }
  return undefined
}

/** The same request with `fresh` in place of `id` in its path, and the way back for an answer that repeats it. */
export function swap(request: Request, url: URL, id: string, fresh: string) {
  url.pathname = url.pathname
    .split("/")
    .map((part) => (decodeURIComponent(part) === id ? fresh : part))
    .join("/")
  return {
    request: new Request(url, request),
    restore: async (response: Response) =>
      response.headers.get("content-type")?.includes("json")
        ? new Response((await response.text()).replaceAll(fresh, id), response)
        : response,
  }
}
