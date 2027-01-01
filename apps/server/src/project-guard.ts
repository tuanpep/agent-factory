export * as ProjectGuard from "./project-guard"

import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import type { Auth } from "@xone/contracts/auth"

import { Policy } from "./auth/policy"
import { Http } from "./http"
import { PersonalGuard } from "./personal-guard"

/** Writes a member may make to another person's conversation: a branch is their own copy, in the same project. */
const MEMBER_WRITES: ReadonlySet<string> = new Set(["session.branch"])

/** Routes whose `sessionID` or `runID` names something other than a conversation or its run. */
const OTHER = new Set(["auth", "agentTest"])

type Named = { sessionID: string | undefined; runID?: string; id: string; fresh: () => string; owned: boolean }

/** The conversation a path parameter leads to. */
async function conversationOf(
  app: Builder.Info,
  name: string,
  id: string,
  group: string,
  actor: Auth.Actor,
): Promise<Named | undefined> {
  if (name === "sessionID" && !OTHER.has(group))
    return { id, sessionID: id, fresh: PersonalGuard.FRESH.sessionID, owned: true }
  const wait =
    name === "waitID" || (name === "requestID" && group === "permission")
      ? await app.engine.getWait(id, { id: actor.id, admin: true })
      : undefined
  const runID = wait?.runID ?? (name === "runID" && !OTHER.has(group) ? id : undefined)
  if (runID === undefined) return undefined
  const run = await app.engine.store.get(runID)
  if (!run) return undefined
  await app.projects.index([run])
  const standing = app.projects.runStanding(run, actor.id)
  if (!standing) return undefined
  return {
    id,
    sessionID: undefined,
    runID,
    fresh: wait ? PersonalGuard.FRESH.waitID : PersonalGuard.FRESH.runID,
    // A request put to a role, such as approvers, is answered by whoever holds it; the engine decides that.
    owned: wait?.role === undefined,
  }
}

/**
 * The one place a route that names a project conversation, or a run or request of one, is held to its members. Someone
 * who is not in the project gets the answer for an ID that does not exist. A member reads; only the person who started
 * the conversation changes it, and nobody does once the project is closed. Admins are treated as everywhere else.
 */
export async function check(
  app: Builder.Info,
  request: Request,
  actor: () => Auth.Actor,
): Promise<Response | { request: Request; restore: (response: Response) => Promise<Response> } | undefined> {
  if (!app.projects.any()) return undefined
  const url = new URL(request.url)
  const route = Policy.match(request.method, url.pathname)
  if (!route || route.policy === "public") return undefined
  const group = route.key.split(".")[0]!
  const reads = request.method === "GET" || request.method === "HEAD"
  for (const [name, id] of Object.entries(PersonalGuard.paramsOf(route.key, url.pathname))) {
    if (!["sessionID", "runID", "waitID", "requestID"].includes(name)) continue
    const caller = actor()
    if (Access.isAdmin(caller)) continue
    const named = await conversationOf(app, name, id, group, caller)
    if (!named) continue
    const run = named.runID === undefined ? undefined : await app.engine.store.get(named.runID)
    const standing = run ? app.projects.runStanding(run, caller.id) : app.projects.standing(named.sessionID!, caller.id)
    if (!standing || !named.owned) continue
    if (!standing.member) return PersonalGuard.swap(request, url, id, named.fresh())
    if (reads) continue
    const starter = run ? run.userID : (await app.engine.getSession(named.sessionID!))?.userID
    if (standing.closed || (starter !== caller.id && !MEMBER_WRITES.has(route.key)))
      return Http.error(
        "forbidden",
        "Only the person who started this conversation can change it, and only while the project is open",
      )
  }
  return undefined
}
