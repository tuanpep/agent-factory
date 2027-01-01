import { Access } from "@xone/builder/access"
import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Projects } from "@xone/builder/projects"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import type { Project } from "@xone/contracts/project"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

const MAX_FILES = 200

/** Shared projects: their members, the conversations that belong to them and the files in those. */
export function projectHandlers(app: Builder.Info, artifacts: Artifacts.Service, identity: IdentityStore.Store) {
  const projects = app.projects
  const missing = () => Http.error("not_found", "No project with that ID")
  const closed = () => Http.error("conflict", "This project is closed")

  /** Whether the project's workspace is one this person belongs to. */
  const inWorkspace = (project: Project.Info, actor: Auth.Actor) =>
    !app.workspaces.enforced() ||
    Access.isAdmin(actor) ||
    (project.workspaceID !== undefined && app.workspaces.inWorkspace(project.workspaceID, actor))

  /** The project, for its members and admins; anyone else is told it does not exist. */
  function found(projectID: string, actor: Auth.Actor) {
    const project = projects.project(projectID)
    const role = projects.role(projectID, actor.id)
    if (!project || !(role || Access.isAdmin(actor)) || !inWorkspace(project, actor)) return undefined
    return { project, role, owner: role === "owner" || Access.isAdmin(actor) }
  }
  const ownerOnly = () => Http.error("forbidden", "Only a project owner can do that")

  const names = async (userIDs: string[]) =>
    new Map(await Promise.all([...new Set(userIDs)].map(async (id) => [id, await identity.user(id)] as const)))

  async function detail(projectID: string, actor: Auth.Actor): Promise<Project.Detail> {
    const members = projects.members(projectID)
    const accounts = await names(members.map((member) => member.userID))
    const role = projects.role(projectID, actor.id)
    return {
      ...projects.project(projectID)!,
      ...(role ? { role } : {}),
      members: members.map((member) => ({
        userID: member.userID as Project.Member["userID"],
        role: member.role,
        addedAt: member.addedAt,
        name: accounts.get(member.userID)?.name ?? "",
        email: accounts.get(member.userID)?.email ?? "",
      })),
    }
  }

  /** An agent this person may talk to here. A personal agent is its owner's alone, so no project holds one. */
  const usable = (agentID: string, actor: Auth.Actor, workspaceID: string | undefined) =>
    app.agents.get(agentID) !== undefined &&
    app.agentRecords.get(agentID)?.scope !== "personal" &&
    app.workspaces.mayRun(agentID, actor) &&
    app.grants.mayUse(agentID, actor) &&
    (!app.workspaces.enforced() || app.workspaces.workspaceOf("agent", agentID) === workspaceID)

  const unknownAgent = (agentID: string) => Http.error("bad_request", `Unknown agent '${agentID}'`)

  const conversationsOf = async (projectID: string, actor: Auth.Actor) =>
    (await Promise.all(projects.sessions(projectID).map((id) => app.engine.getSession(id))))
      .flatMap((session) => (session && !app.workspaces.hides("agent", session.agentID, actor) ? [session] : []))
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  return new Hono()
    .get(Api.routes.project.list.path, (c) => {
      const actor = Middleware.actorOf(c)
      return Http.json(projects.list(actor.id).filter((project) => inWorkspace(project, actor)))
    })
    .post(Api.routes.project.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.project.create.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const workspaceID = app.workspaces.enforced() ? app.workspaces.targetWorkspace(actor) : undefined
      const refused = input.data.agentIDs.find((id) => !usable(id, actor, workspaceID))
      if (refused) return unknownAgent(refused)
      const project = await projects.create({ ...input.data, ...(workspaceID ? { workspaceID } : {}) }, actor)
      return Http.json(await detail(project.id, actor), 201)
    })
    .get(Api.routes.project.get.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      return here ? Http.json(await detail(here.project.id, actor)) : missing()
    })
    .patch(Api.routes.project.update.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      if (!here.owner) return ownerOnly()
      if (here.project.closedAt !== null) return closed()
      const input = await Http.body(c.req.raw, Api.routes.project.update.body)
      if ("response" in input) return input.response
      const refused = input.data.agentIDs?.find((id) => !usable(id, actor, here.project.workspaceID))
      if (refused) return unknownAgent(refused)
      await projects.update(here.project, input.data, actor)
      return Http.json(await detail(here.project.id, actor))
    })
    .post(Api.routes.project.close.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      if (!here.owner) return ownerOnly()
      await projects.close(here.project, actor)
      return Http.json(await detail(here.project.id, actor))
    })
    .post(Api.routes.project.addMember.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      if (!here.owner) return ownerOnly()
      if (here.project.closedAt !== null) return closed()
      const input = await Http.body(c.req.raw, Api.routes.project.addMember.body)
      if ("response" in input) return input.response
      const account = await identity.userByEmail(input.data.email.trim().toLowerCase())
      if (!account || account.disabled || account.service || !inWorkspace(here.project, Access.actor(account)))
        return Http.invalid([{ path: ["email"], message: "No one you can add has that email" }])
      return projects
        .addMember(here.project.id, account.id, input.data.role, actor)
        .then(async () => Http.json(await detail(here.project.id, actor), 201), lastOwner)
    })
    .delete(Api.routes.project.removeMember.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      const userID = c.req.param("userID")
      // Leaving is always allowed, also from a closed project.
      if (userID !== actor.id && !here.owner) return ownerOnly()
      return projects
        .removeMember(here.project.id, userID, actor)
        .then((removed) => (removed ? Http.empty() : Http.error("not_found", "No member with that ID")), lastOwner)
    })
    .get(Api.routes.project.conversations.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      const sessions = await conversationsOf(here.project.id, actor)
      const accounts = await names(sessions.flatMap((session) => session.userID ?? []))
      return Http.json(
        sessions.map((session) => ({ ...session, startedBy: accounts.get(session.userID ?? "")?.name ?? "" })),
      )
    })
    .post(Api.routes.project.startConversation.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      if (!here.role) return Http.error("forbidden", "Only a member can start a conversation in a project")
      if (here.project.closedAt !== null) return closed()
      const input = await Http.body(c.req.raw, Api.routes.project.startConversation.body)
      if ("response" in input) return input.response
      const { agentID } = input.data
      if (!usable(agentID, actor, here.project.workspaceID)) return unknownAgent(agentID)
      const session = await app.engine.createSession({ agentID }, actor.id)
      await projects.link(session.id, here.project.id)
      return Http.json({ ...session, startedBy: actor.name }, 201)
    })
    .get(Api.routes.project.files.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const here = found(c.req.param("projectID"), actor)
      if (!here) return missing()
      const sessions = await conversationsOf(here.project.id, actor)
      // A conversation's newest run sees all its files, both the uploaded and the written ones.
      const files = await Promise.all(
        sessions.map(async ({ id: sessionID, lastRunID: runID }) =>
          runID
            ? (await artifacts.listWorkspace(runID)).map(({ id, filename }) => ({ id, filename, runID, sessionID }))
            : [],
        ),
      )
      return Http.json(files.flat().slice(0, MAX_FILES))
    })
}

function lastOwner(cause: unknown) {
  if (cause instanceof Projects.LastOwnerError) return Http.error("conflict", cause.message)
  throw cause
}
