import { Engine } from "@xone/agent/engine"
import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Evidence } from "@xone/builder/evidence"
import { Integrations } from "@xone/builder/integrations"
import { Integration } from "@xone/contracts/integration"
import type { Run as RunContract } from "@xone/contracts/run"
import { Hono } from "hono"
import type { Context } from "hono"

import type { AppsFrames } from "../apps-frames"
import { Middleware } from "../auth/middleware"
import { AgUiStream } from "../ag-ui-stream"
import { EventFeed } from "../event-feed"
import { Http } from "../http"
import { TraceContext } from "../trace-context"
import { artifactResponse, downloadResponse } from "./artifact"
import { responderOf } from "./wait"

export function runHandlers(app: Builder.Info, artifacts: Artifacts.Service, appsFrames?: AppsFrames.Config) {
  const engine = app.engine
  const keyRun = (run: { origin?: RunContract.Origin }, key: { id: string }) =>
    (run.origin?.kind === "agent_key" || run.origin?.kind === "a2a") && run.origin.keyID === key.id
  const visible = (
    run: { id?: string; userID?: string; agentID?: string },
    actor: ReturnType<typeof Middleware.actorOf>,
  ) => (run.id ? app.workspaces.mayReadRun({ ...run, id: run.id }, actor) : Access.canManage(run.userID ?? null, actor))
  /** Citations are checked against the viewer's access on every read, not once when the run recorded them. */
  /** The binding an agent key reads through. Undefined for everyone else, who see runs as before. */
  const bindingOf = async (key: ReturnType<typeof Middleware.agentKeyOf>, operation: "status" | "outcome") =>
    key ? app.integrations.authorize({ kind: "agent_key", keyID: key.id as never }, operation) : undefined
  /** The run as this caller may see it, or undefined when it is not theirs. A bound key sees no delegated run. */
  async function viewed(c: Context, operation: "status" | "outcome") {
    const actor = Middleware.actorOf(c)
    const key = Middleware.agentKeyOf(c)
    const binding = await bindingOf(key, operation)
    const run = await engine.store.get(c.req.param("runID")!)
    if (!run || !readable(run, actor, key) || (binding && run.parentRunID !== null)) return undefined
    return binding ? app.integrations.project(run, binding) : run
  }
  const served = <T extends RunContract.Info>(runs: T[], actor: ReturnType<typeof Middleware.actorOf>) =>
    Promise.all(runs.map((run) => Evidence.run(run, (citations) => app.knowledge.resolveCitations(citations, actor))))
  const readable = (
    run: { userID?: string; origin?: RunContract.Origin },
    actor: ReturnType<typeof Middleware.actorOf>,
    key: ReturnType<typeof Middleware.agentKeyOf>,
  ) => (key ? keyRun(run, key) : visible(run, actor))
  return (
    new Hono()
      .get(Api.routes.run.list.path, async (c) => {
        const parsed = Http.query(c.req.raw, Api.routes.run.list.query)
        if ("response" in parsed) return parsed.response
        const actor = Middleware.actorOf(c)
        const key = Middleware.agentKeyOf(c)
        const binding = await bindingOf(key, "status")
        const { topLevel, sessionless, workspaceID, ...filters } = parsed.data
        const operator = !key && app.workspaces.mayOperateRuns(actor, workspaceID)
        const scope = key ? undefined : app.workspaces.agentScope(actor, workspaceID)
        const page = await engine.store.listPage({
          ...filters,
          ...(scope ? { scope } : {}),
          sessionless: sessionless === "true",
          // A bound key sees no delegated run.
          topLevel: topLevel === "true" || binding !== undefined,
          // Only an admin's own browser or token sees other people's runs, and legacy unowned ones.
          // A workspace operator may list that workspace's runs; the transcript stays with the owner.
          ...(key || (!Access.isAdmin(actor) && !operator) ? { userID: actor.id } : {}),
          ...(key ? { agentKeyID: key.id } : {}),
        })
        // An agent key is already limited to its own runs, whichever workspaces its owner belongs to.
        await app.projects.index(page.items)
        const items = key
          ? page.items
          : app.workspaces
              .scoped("run", page.items, (run) => run.id, actor, workspaceID)
              .filter((run) => app.workspaces.mayAuditRun(run, actor) || app.workspaces.mayReadRun(run, actor))
        const redacted = items.map((run) => (key || app.workspaces.mayReadRun(run, actor) ? run : auditOnly(run)))
        const shown = binding
          ? await Promise.all(redacted.map((run) => app.integrations.project(run, binding)))
          : redacted
        return Http.json({ ...page, items: await served(shown, actor) })
      })
      .get(Api.routes.run.appView.path, async (c) => {
        const run = await viewed(c, "outcome")
        const found =
          appsFrames && run ? await app.mcpApps.view(run.id, c.req.param("callID"), Middleware.actorOf(c)) : undefined
        if (!appsFrames || !found) return Http.error("not_found", "No app to show")
        const { resourceHash, ...view } = found
        return Http.json({
          ...view,
          frameURL: `${appsFrames.origin}/frame/${view.toolboxID}/${resourceHash}`,
          origin: appsFrames.origin,
        })
      })
      .post(Api.routes.run.appCall.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.run.appCall.body)
        if ("response" in input) return input.response
        // A person looking at an app asks for its calls; an agent key has no app to look at.
        const run = Middleware.agentKeyOf(c) ? undefined : await viewed(c, "outcome")
        try {
          const started =
            appsFrames && run
              ? await app.mcpApps.call(run.id, c.req.param("callID"), input.data, Middleware.actorOf(c))
              : undefined
          return started ? Http.json(started, 201) : Http.error("not_found", "No app to show")
        } catch (cause) {
          return refusal(cause)
        }
      })
      /** Starts a run that lives on the server, and answers at once. */
      .post(Api.routes.run.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.run.create.body)
        if ("response" in input) return input.response
        const key = Middleware.agentKeyOf(c)
        // A browser cookie is the Chat and Studio sites, other credentials are API clients.
        const caller = {
          transport: Middleware.authMethodOf(c) === "cookie" ? ("chat" as const) : ("api" as const),
          actor: Middleware.actorOf(c),
          ...(key ? { agentKey: key } : {}),
        }
        const traceLink = TraceContext.parse(c.req.header("traceparent"))
        try {
          const binding =
            key && (await app.integrations.authorize({ kind: "agent_key", keyID: key.id as never }, "start"))
          if (binding) {
            const { run, replayed } = await app.integrations.start(
              caller,
              { ...input.data, requestID: c.req.header(Integration.REQUEST_ID_HEADER) },
              traceLink,
            )
            const shown = await served([await app.integrations.project(run, binding)], caller.actor)
            return Http.json(shown[0], replayed ? 200 : 201)
          }
          const { start } = await app.admitRun(caller, input.data)
          return Http.json(await engine.start({ ...start, ...(traceLink ? { traceLink } : {}) }), 201)
        } catch (cause) {
          return refusal(cause)
        }
      })
      .get(Api.routes.run.get.path, async (c) => {
        const info = await viewed(c, "status")
        return info
          ? Http.json((await served([info], Middleware.actorOf(c)))[0])
          : Http.error("not_found", "No run with that ID")
      })
      .get(Api.routes.run.artifacts.path, async (c) => {
        const run = await viewed(c, "outcome")
        if (!run) return Http.error("not_found", "No run with that ID")
        return artifactResponse(async () => {
          const response = Http.json(await artifacts.list(run.id, c.req.raw.signal))
          response.headers.set("Cache-Control", "no-store")
          return response
        })
      })
      .get(Api.routes.run.download.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.run.download.query)
        if ("response" in query) return query.response
        const { artifactID } = c.req.param()
        const run = await viewed(c, "outcome")
        if (!run) return Http.error("not_found", "No run with that ID")
        return artifactResponse(async () => {
          const file =
            query.data.version === undefined
              ? await artifacts.download(run.id, artifactID, c.req.raw.signal)
              : await artifacts.downloadVersion(run.id, artifactID, query.data.version, c.req.raw.signal)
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
        // The trace holds what every tool was given and answered, which no binding operation exposes.
        if (await bindingOf(Middleware.agentKeyOf(c), "status"))
          return Http.error("forbidden", "A bound integration reads run status, not the event trace")
        const after = parseAfter(c.req.query("after") ?? c.req.header("Last-Event-ID"))
        if (after === undefined)
          return Http.error("bad_request", "after and Last-Event-ID must be a non-negative integer")
        const actor = Middleware.actorOf(c)
        return EventFeed.response(c.req.raw, (send, disconnected) => follow(runID, actor, after, send, disconnected))
      })
      /**
       * AG-UI 1.0 stream of the same run. Chat and Studio follow this route. `after` is the expansion sequence.
       * Dropping the stream does not cancel the run. An interrupt ends this HTTP stream; the run stays waiting.
       */
      .get(Api.routes.run.agUi.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await engine.store.get(runID)
        if (!run || !readable(run, Middleware.actorOf(c), Middleware.agentKeyOf(c)))
          return Http.error("not_found", "No run with that ID")
        if (await bindingOf(Middleware.agentKeyOf(c), "status"))
          return Http.error("forbidden", "A bound integration reads run status, not the event trace")
        const after = parseAfter(c.req.query("after") ?? c.req.header("Last-Event-ID"))
        if (after === undefined)
          return Http.error("bad_request", "after and Last-Event-ID must be a non-negative integer")
        const actor = Middleware.actorOf(c)
        return EventFeed.response(c.req.raw, (send, disconnected) => {
          let expansion = 0
          return AgUiStream.follow(app, run, actor, disconnected, {
            behind: () => after >= expansion,
            write(items, event) {
              for (const item of items) {
                if (!("seq" in event)) send(item)
                else if (++expansion > after) send(item, expansion)
              }
            },
          })
        })
      })
      /** Only the user who started the run, or an admin, may cancel it. Others are told it does not exist. */
      .post(Api.routes.run.cancel.path, async (c) => {
        const run = await engine.store.get(c.req.param("runID"))
        const allowed = run && visible(run, Middleware.actorOf(c))
        // A run whose process died is cancelled too, before any sweep has continued it.
        if (!allowed || !(await engine.cancelAnywhere(run.id)))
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
          return (await engine.sendAnywhere(run.id, data.message))
            ? Http.empty()
            : Http.error("not_found", "No running run with that ID")
        const responder = responderOf(Middleware.actorOf(c))
        const wait = await engine.getWait(data.requestID, responder)
        const answered =
          wait?.kind === "question" && wait.runID === run.id && wait.status === "pending"
            ? await engine.answer(wait.id, { action: "answer", data: { answer: data.answer } }, responder)
            : undefined
        return answered?.kind === "accepted"
          ? Http.empty()
          : Http.error("not_found", "No pending question with that ID in this run")
      })
  )

  async function follow(
    runID: string,
    actor: ReturnType<typeof Middleware.actorOf>,
    after: number,
    send: (data: unknown, id?: number) => void,
    disconnected: AbortSignal,
  ) {
    const ended = Promise.withResolvers<void>()
    disconnected.addEventListener("abort", () => ended.resolve(), { once: true })
    // Checking access is asynchronous: events are chained so they leave in the order they arrived.
    let sending = Promise.resolve()
    const unsubscribe = await engine.subscribe(runID, after, (event) => {
      sending = sending
        .then(async () => {
          const shown = await Evidence.event(event, (citations) => app.knowledge.resolveCitations(citations, actor))
          // Live-only events have no seq, so they get no `id:` line and cannot be resumed from.
          send(shown, "seq" in shown ? shown.seq : undefined)
          if (shown.type === "run.finished") ended.resolve()
        })
        // Nothing is sent unchecked: the stream ends and the client resumes from the last event it got.
        .catch(() => ended.resolve())
    })
    // A finished run replayed from after its end has nothing more to send, and a client may have left meanwhile.
    if ((!engine.isActive(runID) && !engine.isFollowing(runID)) || disconnected.aborted)
      void sending.then(() => ended.resolve())
    await ended.promise
    unsubscribe()
  }
}

/** What a workspace operator sees of someone else's run in a list: its state and cost, none of its content. */
function auditOnly(run: RunContract.Info): RunContract.Info {
  return {
    id: run.id,
    task: "",
    agentID: run.agentID,
    agent: run.agent,
    model: run.model,
    parentRunID: run.parentRunID,
    sessionID: run.sessionID,
    ...(run.userID === undefined ? {} : { userID: run.userID }),
    ...(run.triggerID === undefined ? {} : { triggerID: run.triggerID }),
    ...(run.origin === undefined ? {} : { origin: run.origin }),
    status: run.status,
    ...(run.stopReason === undefined ? {} : { stopReason: run.stopReason }),
    createdAt: run.createdAt,
    finishedAt: run.finishedAt,
    answer: null,
    steps: run.steps,
    toolCalls: run.toolCalls,
    toolErrors: run.toolErrors,
    usage: run.usage,
  }
}

/** The answer to a refused start. Anything unexpected, and `ForbiddenError`, is left to the server's error handler. */
export function refusal(cause: unknown) {
  if (cause instanceof Engine.StaleDraftError) return conflict("expectedDraftRevision", cause.message)
  if (cause instanceof Access.SelectorConflictError) return conflict(cause.field, cause.message)
  if (cause instanceof Access.NotPublishedError) return conflict("agentID", cause.message)
  if (cause instanceof Integrations.RequestConflictError) return conflict("requestID", cause.message)
  if (cause instanceof Access.SessionNotFoundError) return Http.error("not_found", cause.message)
  if (cause instanceof Engine.RunLimitError) return Http.error("rate_limited", cause.message)
  // The caller's to fix: bad input, a session's agent mismatch, a previous run still going, or anything but plain text
  // sent to one (`Engine.QueuedInputError`, a `ConflictError`).
  if (
    cause instanceof Engine.InputError ||
    cause instanceof Engine.ConflictError ||
    cause instanceof Engine.UnknownError
  )
    return Http.error("bad_request", cause.message)
  throw cause
}

function conflict(field: string, message: string) {
  return Http.conflict([{ path: [field], message }], undefined)
}

/** Absent means replay from the start; present must be a non-negative integer, never silently coerced. */
function parseAfter(raw: string | undefined): number | undefined {
  if (raw === undefined) return 0
  if (!/^\d+$/.test(raw)) return undefined
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : undefined
}
