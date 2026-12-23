import { Engine } from "@xone/agent/engine"
import { Input } from "@xone/agent/input"
import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import type { Run as RunContract } from "@xone/contracts/run"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { EventFeed } from "../event-feed"
import { Http } from "../http"
import { artifactResponse, downloadResponse } from "./artifact"

export function runHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  const engine = app.engine
  const keyRun = (run: { origin?: RunContract.Origin }, key: { id: string }) =>
    run.origin?.kind === "agent_key" && run.origin.keyID === key.id
  const visible = (run: { userID?: string }, actor: ReturnType<typeof Middleware.actorOf>) =>
    Access.canManage(run.userID ?? null, actor)
  const readable = (
    run: { userID?: string; origin?: RunContract.Origin },
    actor: ReturnType<typeof Middleware.actorOf>,
    key: ReturnType<typeof Middleware.agentKeyOf>,
  ) => (key ? keyRun(run, key) : visible(run, actor))
  return (
    new Hono()
      .get(Api.routes.run.list.path, async (c) => {
        const actor = Middleware.actorOf(c)
        const key = Middleware.agentKeyOf(c)
        if (key) {
          const runs = await engine.store.listByUser(actor.id)
          return Http.json(runs.filter((run) => keyRun(run, key)))
        }
        const runs = Access.isAdmin(actor) ? await engine.store.list() : await engine.store.listByUser(actor.id)
        return Http.json(runs.filter((run) => visible(run, actor)))
      })
      /** Starts a run that lives on the server, and answers at once. */
      .post(Api.routes.run.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.run.create.body)
        if ("response" in input) return input.response
        const actor = Middleware.actorOf(c)
        const key = Middleware.agentKeyOf(c)
        if (key) {
          if (input.data.sessionID !== undefined)
            return Http.error("forbidden", "Agent API keys may only start new runs")
          if (input.data.agentID !== undefined && input.data.agentID !== key.agentID)
            return Http.error("forbidden", "This API key may only start runs of its agent")
          if (input.data.draft) return Http.error("forbidden", "Agent API keys may not run agent drafts")
        }
        const session = input.data.sessionID === undefined ? undefined : await engine.getSession(input.data.sessionID)
        if (input.data.sessionID !== undefined && (!session || !Access.canManage(session.userID ?? null, actor)))
          return Http.error("not_found", "No session with that ID")
        if (input.data.draft) {
          // A handoff moves a session to another agent and the engine follows its latest run, so check that agent.
          const previous = session?.lastRunID ? await engine.store.get(session.lastRunID) : undefined
          const draftAgentID =
            input.data.agentID ?? previous?.agentID ?? session?.agentID ?? engine.agents.default()?.id
          // Reading an agent is limited to its maintainers and admins, and so is running its draft.
          if (draftAgentID !== undefined) app.agents.get(draftAgentID, actor)
        }
        // The server records the origin; a browser cookie is the Chat site, other credentials are API clients.
        const origin: RunContract.Origin = key
          ? { kind: "agent_key", keyID: key.id }
          : Middleware.authMethodOf(c) === "cookie"
            ? { kind: "chat" }
            : { kind: "api" }
        const start = {
          ...input.data,
          ...(key ? { agentID: key.agentID } : {}),
          userID: actor.id,
          origin,
        }
        const files: { filename: string; mediaType: string }[] = []
        if (start.attachments?.length) {
          if (start.sessionID === undefined)
            return Http.error("bad_request", "Attachments need a session workspace: upload them to a session first")
          for (const artifactID of start.attachments) {
            const info = await artifacts.sessionInfo(start.sessionID, artifactID)
            if (!info) return Http.error("bad_request", `Attachment '${artifactID}' is not in this session workspace`)
            files.push({ filename: info.filename, mediaType: info.mediaType })
          }
        }
        const targetAgentID = start.agentID ?? session?.agentID ?? engine.agents.default()?.id
        const agent = targetAgentID === undefined ? undefined : engine.agents.get(targetAgentID)
        if (agent) {
          const checked = Input.validate(agent.input, {
            ...(start.task === undefined ? {} : { task: start.task }),
            ...(start.inputs === undefined ? {} : { inputs: start.inputs }),
            files,
          })
          if ("errors" in checked)
            return Http.error(
              "bad_request",
              checked.errors.map((error) => `${error.path.join(".") || "input"}: ${error.message}`).join("; "),
            )
        }
        // A session's agent mismatch, or a previous run still going, is the caller's to fix.
        try {
          return Http.json(await engine.start(start), 201)
        } catch (cause) {
          if (cause instanceof Engine.ConflictError || cause instanceof Engine.UnknownError) {
            return Http.error("bad_request", cause.message)
          }
          throw cause
        }
      })
      .get(Api.routes.run.get.path, async (c) => {
        const info = await engine.store.get(c.req.param("runID"))
        return info && readable(info, Middleware.actorOf(c), Middleware.agentKeyOf(c))
          ? Http.json(info)
          : Http.error("not_found", "No run with that ID")
      })
      .get(Api.routes.run.artifacts.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await engine.store.get(runID)
        if (!run || !readable(run, Middleware.actorOf(c), Middleware.agentKeyOf(c)))
          return Http.error("not_found", "No run with that ID")
        return artifactResponse(async () => {
          const response = Http.json(await artifacts.list(runID, c.req.raw.signal))
          response.headers.set("Cache-Control", "no-store")
          return response
        })
      })
      .get(Api.routes.run.download.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.run.download.query)
        if ("response" in query) return query.response
        const { runID, artifactID } = c.req.param()
        const run = await engine.store.get(runID)
        if (!run || !readable(run, Middleware.actorOf(c), Middleware.agentKeyOf(c)))
          return Http.error("not_found", "No run with that ID")
        return artifactResponse(async () => {
          const file =
            query.data.version === undefined
              ? await artifacts.download(runID, artifactID, c.req.raw.signal)
              : await artifacts.downloadVersion(runID, artifactID, query.data.version, c.req.raw.signal)
          if (!file) return Http.error("not_found", "No ready artifact with that ID in this run")
          return downloadResponse(file.info, file.blob)
        })
      })
      /** Replays stored events after `after` (or Last-Event-ID), follows live ones, and ends with run.finished. */
      .get(Api.routes.run.events.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await engine.store.get(runID)
        if (!run || !readable(run, Middleware.actorOf(c), Middleware.agentKeyOf(c)))
          return Http.error("not_found", "No run with that ID")
        const after = parseAfter(c.req.query("after") ?? c.req.header("Last-Event-ID"))
        if (after === undefined)
          return Http.error("bad_request", "after and Last-Event-ID must be a non-negative integer")
        return EventFeed.response(c.req.raw, (send, disconnected) => follow(runID, after, send, disconnected))
      })
      /** Only the user who started the run, or an admin, may cancel it. Others are told it does not exist. */
      .post(Api.routes.run.cancel.path, async (c) => {
        const run = await engine.store.get(c.req.param("runID"))
        if (!run || !Access.canManage(run.userID ?? null, Middleware.actorOf(c)) || !engine.cancel(run.id))
          return Http.error("not_found", "No running run with that ID")
        return Http.empty()
      })
      /** Answers a pending `ask_user` question, or queues a message for the run's next step. */
      .post(Api.routes.run.input.path, async (c) => {
        const run = await engine.store.get(c.req.param("runID"))
        if (!run || !visible(run, Middleware.actorOf(c))) return Http.error("not_found", "No run with that ID")
        const input = await Http.body(c.req.raw, Api.routes.run.input.body)
        if ("response" in input) return input.response
        const data = input.data
        if ("message" in data)
          return engine.send(run.id, data.message)
            ? Http.empty()
            : Http.error("not_found", "No running run with that ID")
        const request = engine.permission.questions(run.id).find((candidate) => candidate.id === data.requestID)
        if (!request || !engine.permission.answerQuestion(request.id, data.answer))
          return Http.error("not_found", "No pending question with that ID in this run")
        return Http.empty()
      })
  )

  async function follow(
    runID: string,
    after: number,
    send: (data: unknown, id?: number) => void,
    disconnected: AbortSignal,
  ) {
    const ended = Promise.withResolvers<void>()
    disconnected.addEventListener("abort", () => ended.resolve(), { once: true })
    const unsubscribe = await engine.subscribe(runID, after, (event) => {
      // Live-only events have no seq, so they get no `id:` line and cannot be resumed from.
      send(event, "seq" in event ? event.seq : undefined)
      if (event.type === "run.finished") ended.resolve()
    })
    // A finished run replayed from after its end has nothing more to send, and a client may have left meanwhile.
    if (!engine.isActive(runID) || disconnected.aborted) ended.resolve()
    await ended.promise
    unsubscribe()
  }
}

/** Absent means replay from the start; present must be a non-negative integer, never silently coerced. */
function parseAfter(raw: string | undefined): number | undefined {
  if (raw === undefined) return 0
  if (!/^\d+$/.test(raw)) return undefined
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : undefined
}
