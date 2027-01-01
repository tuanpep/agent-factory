import { Engine } from "@xone/agent/engine"
import { Input } from "@xone/agent/input"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import { Api } from "@xone/contracts/api"
import { Artifact } from "@xone/contracts/artifact"
import type { Auth } from "@xone/contracts/auth"
import type { Session } from "@xone/contracts/session"
import { TaskList } from "@xone/contracts/task-list"
import type { Builder } from "@xone/builder/builder"
import { Evidence } from "@xone/builder/evidence"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { TraceContext } from "../trace-context"
import { refusal } from "./run"

export function sessionHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  const engine = app.engine
  /** A branch also shows the turns it inherited, oldest first, while their source still holds them. */
  const turnsOf = async (session: Pick<Session.Info, "id" | "branchedFrom">) => {
    const inherited = session.branchedFrom?.inheritedRunIDs ?? []
    const found = await engine.store.getRuns(inherited)
    return [...inherited.flatMap((id) => found.get(id) ?? []), ...(await engine.sessionRuns(session.id))]
  }
  const visibleRuns = async (session: Pick<Session.Info, "id" | "branchedFrom">, actor: Auth.Actor) =>
    Promise.all(
      (await turnsOf(session))
        .filter((run) => app.workspaces.mayReadRun(run, actor))
        .map((run) => Evidence.run(run, (citations) => app.knowledge.resolveCitations(citations, actor))),
    )
  /** A project conversation is read by its members, whoever started it; any other only by its owner. */
  const mayRead = (session: Pick<Session.Info, "id" | "userID">, actor: Auth.Actor) => {
    const standing = app.projects.standing(session.id, actor.id)
    return standing ? standing.member || Access.isAdmin(actor) : Access.canManage(session.userID ?? null, actor)
  }
  /** A branch has its own workspace, so the files its conversation names are copied into it. */
  async function copyFiles(from: string, to: string, ids: readonly string[], signal: AbortSignal) {
    const copies = new Map<string, string>()
    for (const id of ids) {
      const file = await artifacts.sessionAttachment(from, id, signal)
      if (!file) throw new Engine.ConflictError("A file of this conversation is no longer available")
      const saved = await artifacts.upload(
        to,
        { filename: file.filename, bytes: new Uint8Array(file.bytes), mediaType: file.mediaType },
        signal,
      )
      copies.set(id, saved.id)
    }
    return copies
  }
  return new Hono()
    .get(Api.routes.session.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.session.list.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      const { workspaceID, ...filters } = query.data
      const scope = app.workspaces.agentScope(actor, workspaceID)
      const owner = Access.isAdmin(actor) ? undefined : actor.id
      const page = await engine.listSessions(filters, owner, scope, app.projects.hiddenSessions(actor))
      // Conversations from before an agent was shared stay their creator's.
      const items = page.items.filter((session) => !app.personalAgents.sealedRun(session, actor.id))
      return Http.json({ ...page, items })
    })
    .post(Api.routes.session.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.create.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const agentID = input.data.agentID ?? app.defaultAgentID()
      // A session answers with its agent's name, so making one needs the same grant as running it.
      if (agentID !== undefined && !(app.workspaces.mayRun(agentID, actor) && app.grants.mayUse(agentID, actor)))
        return Http.error("bad_request", `Unknown agent '${agentID}'`)
      try {
        return Http.json(await engine.createSession(input.data, actor.id), 201)
      } catch (cause) {
        if (cause instanceof Engine.UnknownError) {
          // The engine's own refusal lists every agent of the install.
          if (!Access.isAdmin(actor) || app.personalAgents.any())
            return Http.error("bad_request", `Unknown agent '${agentID ?? ""}'`)
          return Http.error("bad_request", cause.message)
        }
        throw cause
      }
    })
    .get(Api.routes.session.get.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(c.req.param("sessionID"))
      if (!session || !mayRead(session, actor)) return Http.error("not_found", "No session with that ID")
      return Http.json({ session, runs: await visibleRuns(session, actor) })
    })
    .post(Api.routes.session.branch.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.branch.body)
      if ("response" in input) return input.response
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const source = await engine.getSession(sessionID)
      if (!source || !mayRead(source, actor)) return Http.error("not_found", "No session with that ID")
      const named = await engine.store.get(input.data.runID)
      if (!named || !app.workspaces.mayReadRun(named, actor))
        return Http.error("not_found", "No turn with that ID in this session")
      let branch: Awaited<ReturnType<typeof engine.branchSession>>
      try {
        branch = await engine.branchSession(sessionID, named.id, actor.id)
      } catch (cause) {
        if (cause instanceof Engine.UnknownError) return Http.error("not_found", cause.message)
        return refusal(cause)
      }
      const { session, turn } = branch
      // A copy of a project conversation stays in the project.
      const project = app.projects.standing(sessionID, actor.id)?.projectID
      try {
        if (project) await app.projects.link(session.id, project)
        const copies = await copyFiles(sessionID, session.id, branch.attachments, c.req.raw.signal)
        const task = Input.unrender(input.data.task ?? turn.task, turn.inputs)
        const { start } = await app.admitRun(
          { transport: Middleware.authMethodOf(c) === "cookie" ? "chat" : "api", actor },
          {
            sessionID: session.id,
            ...(task === undefined ? {} : { task }),
            ...(turn.inputs === undefined ? {} : { inputs: turn.inputs }),
            ...(turn.attachments ? { attachments: turn.attachments.map((id) => copies.get(id)!) } : {}),
          },
        )
        const traceLink = TraceContext.parse(c.req.header("traceparent"))
        const run = await engine.start({ ...start, copiedAttachments: copies, ...(traceLink ? { traceLink } : {}) })
        return Http.json({ session: await engine.getSession(session.id), run }, 201)
      } catch (cause) {
        // Nothing ran, so no empty branch is left behind.
        await engine.deleteSession(session.id)
        await app.projects.unlink(session.id)
        await artifacts.deleteSessions([session.id])
        if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
        if (cause instanceof Tool.Error) return Http.error("bad_request", cause.message)
        return refusal(cause)
      }
    })
    .post(Api.routes.session.upload.path, async (c) => {
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(sessionID)
      if (!session || !Access.canManage(session.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      // Required: a page on another site cannot send a custom header without a preflight, which this server refuses.
      const header = c.req.header(Api.FILE_NAME_HEADER)
      const decoded = header === undefined ? undefined : safeDecode(header)
      const name = decoded?.split(/[\\/]/).at(-1)?.trim()
      if (!name)
        return Http.error("bad_request", `Give the file name, URI-encoded, in the ${Api.FILE_NAME_HEADER} header`)
      const mediaType = c.req.header("content-type") ?? "application/octet-stream"
      if (mediaType.startsWith("multipart/form-data"))
        return Http.error("bad_request", "Send the file itself as the body, not a form")
      const bytes = new Uint8Array(await c.req.arrayBuffer())
      if (!bytes.byteLength) return Http.error("bad_request", "The file is empty")
      if (bytes.byteLength > Artifact.MAX_UPLOAD_BYTES)
        return Http.error("bad_request", `Request body is larger than ${Artifact.MAX_UPLOAD_BYTES} bytes`, 413)
      const screened = await app.sensitiveData.file(name, bytes)
      if ("refused" in screened) return Http.error("bad_request", screened.refused)
      try {
        const saved = await artifacts.upload(
          sessionID,
          { filename: name, bytes: screened.bytes, mediaType },
          c.req.raw.signal,
        )
        return Http.json(saved, 201)
      } catch (cause) {
        if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
        if (cause instanceof Tool.Error) return Http.error("bad_request", cause.message)
        throw cause
      }
    })
    .patch(Api.routes.session.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.update.body)
      if ("response" in input) return input.response
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const current = await engine.getSession(sessionID)
      if (!current || !Access.canManage(current.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      const session = await engine.updateSession(sessionID, input.data)
      return session ? Http.json(session) : Http.error("not_found", "No session with that ID")
    })
    .get(Api.routes.session.tasks.path, async (c) => {
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(sessionID)
      if (!session || !mayRead(session, actor)) return Http.error("not_found", "No session with that ID")
      return Http.json((await engine.store.getTaskList(sessionID)) ?? TaskList.empty())
    })
    .put(Api.routes.session.saveTasks.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.saveTasks.body)
      if ("response" in input) return input.response
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(sessionID)
      if (!session || !Access.canManage(session.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      let saved: Awaited<ReturnType<typeof engine.editTaskList>>
      try {
        saved = await engine.editTaskList(sessionID, input.data, actor.id)
      } catch (cause) {
        return refusal(cause)
      }
      if (saved?.kind === "ok") return Http.json(saved.list)
      // An edit has no run, so the store can only answer that the revision moved on.
      if (saved?.kind !== "conflict") return Http.error("not_found", "No session with that ID")
      return Http.conflict(
        [{ path: ["revision"], message: "The task list changed since you read it" }],
        saved.current ?? TaskList.empty(),
      )
    })
    .delete(Api.routes.session.remove.path, async (c) => {
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(sessionID)
      if (!session || !Access.canManage(session.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      const runs = await Store.withDelegated(app.engine.store, await engine.sessionRuns(sessionID))
      let deleted: boolean
      try {
        deleted = await app.retention.actingAs(actor.id, () => engine.deleteSession(sessionID))
      } catch (cause) {
        if (!(cause instanceof Store.SessionActiveError)) throw cause
        const current = await engine.getSession(sessionID)
        return Http.conflict(
          [
            {
              path: ["sessionID"],
              message: `The session has ${cause.activeRunIDs.length} active run(s); cancel or wait for them to finish`,
            },
          ],
          current ? { session: current, runs: await visibleRuns(current, actor) } : undefined,
        )
      }
      if (!deleted) return Http.error("not_found", "No session with that ID")
      await app.projects.unlink(sessionID)
      // A legal hold kept a copy of the chat, and its files stay with it.
      if (!(await app.retention.retained(sessionID))) {
        await artifacts.deleteRuns(runs.map((run) => run.id))
        await artifacts.deleteSessions([sessionID])
      }
      return Http.empty()
    })
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}
