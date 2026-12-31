import { Engine } from "@xone/agent/engine"
import { Store } from "@xone/agent/store"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { AgUi } from "@xone/contracts/ag-ui"
import { Api } from "@xone/contracts/api"
import type { Run } from "@xone/contracts/run"
import type { Wait } from "@xone/contracts/wait"
import { Hono } from "hono"
import type { Context } from "hono"

import { AgUiStream } from "../ag-ui-stream"
import { Middleware } from "../auth/middleware"
import { EventFeed } from "../event-feed"
import { Http } from "../http"
import { TraceContext } from "../trace-context"
import { refusal } from "./run"
import { reachableWait, responderOf } from "./wait"

/**
 * Starting and continuing runs from an AG-UI front end. A client's `threadId` names a session and its `runId` names one
 * stream of a run; both are the caller's own, per agent, so no one reaches another's. See the "AG-UI" section of the
 * README for what is read from the input.
 */
export function agUiHandlers(app: Builder.Info) {
  const engine = app.engine
  const store = engine.store

  return new Hono().post(Api.routes.run.agUiRun.path, async (c) => {
    const body = await Http.body(c.req.raw, Api.routes.run.agUiRun.body)
    if ("response" in body) return body.response
    const input = body.data
    const agentID = c.req.param("agentID")!
    const actor = Middleware.actorOf(c)
    const key = Middleware.agentKeyOf(c)
    if (!Access.canRunAgent(agentID, key))
      return Http.error("forbidden", "This API key may only start runs of its agent")
    if (key && (await app.integrations.authorize({ kind: "agent_key", keyID: key.id as never }, "start")))
      return Http.error("forbidden", "A bound integration reads run status, not the event trace")
    const unsupported = unsupportedOf(input)
    if (unsupported.length) return Http.invalid(unsupported)
    const resume = input.resume?.length ? input.resume : undefined
    // Keys may not call the reply routes, so they may not reply here either.
    if (key && resume)
      return Http.error("forbidden", "An agent API key cannot answer interrupts: the run's user answers them")
    const task = resume ? undefined : newMessage(input.messages)
    if (!resume && task === undefined)
      return Http.invalid([{ path: ["messages"], message: "The last message must be a user message with text only" }])
    const client = {
      caller: JSON.stringify([key?.id ?? actor.id, agentID]),
      threadID: input.threadId,
      clientRunID: input.runId,
      digest: digestOf(
        resume
          ? resume
              .map((entry) => [entry.interruptId, entry.status, entry.payload ?? null] as const)
              .toSorted(([a], [b]) => a.localeCompare(b))
          : task,
      ),
    }

    const earlier = await repeated(c, client)
    if (earlier) return earlier
    return resume ? resumeRun(c, client, resume) : startRun(c, client, agentID, task!)
  })

  /** Streams the run a client run ID already stands for, doing nothing else. Undefined for a new ID. */
  async function repeated(c: Context, client: Client) {
    const bound = (await store.clientRuns(client.caller, client.threadID)).find(
      (found) => found.clientRunID === client.clientRunID,
    )
    if (!bound) return undefined
    if (bound.digest !== client.digest) return conflict("runId", "This runId was already used with other input")
    const run = await readable(c, bound.runID)
    return run ? stream(c, run, client, bound.after) : Http.error("not_found", "No run with that ID")
  }

  async function startRun(c: Context, client: Client, agentID: string, task: string) {
    const actor = Middleware.actorOf(c)
    const key = Middleware.agentKeyOf(c)
    // A browser cookie is the Chat and Studio sites, other credentials are API clients.
    const caller = {
      transport: Middleware.authMethodOf(c) === "cookie" ? ("chat" as const) : ("api" as const),
      actor,
      ...(key ? { agentKey: key } : {}),
    }
    const found = key ? undefined : await store.thread(client.caller, client.threadID)
    const session = found === undefined ? undefined : await engine.getSession(found)
    const previous = session?.lastRunID ? await store.get(session.lastRunID) : undefined
    if (previous?.status === "running")
      return conflict(
        "threadId",
        (await openWaits(previous.id)).length
          ? "This thread's run waits for a reply: answer its interrupts with `resume`"
          : "This thread's previous run is still running: wait for it to finish",
      )
    if (key && (await store.clientRuns(client.caller, client.threadID)).length)
      return Http.error("forbidden", "Agent API keys may only start new runs: use a new threadId")
    const traceLink = TraceContext.parse(c.req.header("traceparent"))
    /** A session made for this request, removed again when no run starts in it. */
    let created: string | undefined
    try {
      let sessionID = session?.id
      if (sessionID === undefined && !key) {
        // Refused here, before there is a session to leave behind.
        await app.admitRun(caller, { task, agentID })
        const made = await engine.createSession({ agentID }, actor.id)
        sessionID = await store.bindThread(client.caller, client.threadID, made.id)
        // Another request gave the thread its session first.
        if (sessionID !== made.id) await engine.deleteSession(made.id)
        else created = made.id
      }
      // A session keeps its agent, also one its conversation was handed to.
      const { start } = await app.admitRun(caller, { task, ...(sessionID ? { sessionID } : { agentID }) })
      const run = await engine.start({
        ...start,
        client: { ...client, after: 0 },
        ...(traceLink ? { traceLink } : {}),
      })
      return stream(c, run, client, 0)
    } catch (cause) {
      // The same request, sent twice at once: the other one started the run.
      const earlier = await repeated(c, client)
      if (earlier) return earlier
      // A run that another request started in it keeps it.
      if (created) await engine.deleteSession(created).catch(() => undefined)
      if (cause instanceof Store.DuplicateRequestError) return conflict("runId", cause.message)
      if (cause instanceof Engine.ConflictError) return conflict("threadId", cause.message)
      return refusal(cause)
    }
  }

  /** Answers the open interrupts of the thread's run. Every entry is checked before any is applied. */
  async function resumeRun(c: Context, client: Client, resume: NonNullable<AgUi.Input["resume"]>) {
    const actor = Middleware.actorOf(c)
    const sessionID = await store.thread(client.caller, client.threadID)
    const session = sessionID === undefined ? undefined : await engine.getSession(sessionID)
    const run = session?.lastRunID ? await readable(c, session.lastRunID) : undefined
    if (!run) return Http.error("not_found", "This thread has no run to resume")
    if (!app.workspaces.mayRun(run.agentID, actor))
      return Http.error("forbidden", "This agent belongs to another workspace")
    const ids = new Set(resume.map((entry) => entry.interruptId))
    if (ids.size !== resume.length) return Http.error("bad_request", "An interrupt may be answered once in `resume`")

    const responder = responderOf(actor)
    const replies: { id: string; reply: Wait.Reply }[] = []
    for (const entry of resume) {
      const wait = await reachableWait(app, entry.interruptId, actor)
      if (!wait || wait.runID !== run.id) return unknown(entry.interruptId)
      const open = isOpen(wait)
      // Giving up on what is already over changes nothing. A client must cancel an interrupt that expired.
      if (entry.status === "cancelled" && !open) continue
      if (!open && wait.status === "pending") return conflict("resume", `Interrupt '${wait.id}' expired`)
      let reply: Wait.Reply
      if (entry.status === "cancelled") {
        const action = wait.actions.find((item) => item === "reject" || item === "rejected")
        if (!action)
          return Http.error("bad_request", `Interrupt '${wait.id}' cannot be cancelled: answer it, or cancel the run`)
        reply = { action }
      } else {
        const payload = AgUi.ResumePayload.safeParse(entry.payload)
        if (!payload.success)
          return Http.error("bad_request", `Interrupt '${wait.id}' needs a payload as its responseSchema describes`)
        reply = payload.data
      }
      const checked = await engine.checkAnswer(wait.id, reply, responder)
      if (checked.kind === "missing") return unknown(wait.id)
      if (checked.kind === "invalid") return Http.error("bad_request", checked.error)
      if (checked.kind === "closed") return conflict("resume", `Interrupt '${wait.id}' was already answered otherwise`)
      if (open) replies.push({ id: wait.id, reply })
    }
    const missing = (await openWaits(run.id)).filter((wait) => !ids.has(wait.id))
    if (missing.length)
      return conflict(
        "resume",
        `resume must answer every open interrupt; missing: ${missing.map((wait) => wait.id).join(", ")}`,
      )

    // The client has everything up to where these interrupts were asked.
    const events = await store.events(run.id)
    const asked = events.findLast((event) => ids.has(AgUi.waitID(event) ?? ""))
    const after = (asked ?? events.at(-1))?.seq ?? 0
    for (const { id, reply } of replies) {
      const answered = await engine.answer(id, reply, responder)
      if (answered.kind !== "accepted") return conflict("resume", `Interrupt '${id}' was answered meanwhile`)
    }
    // Bound after answering: a repeat that finds no binding answers again, which changes nothing.
    if (!(await store.bindClientRun({ ...client, runID: run.id, after })))
      return (await repeated(c, client)) ?? conflict("runId", "This runId is taken")
    return stream(c, run, client, after)
  }

  /** The run, when this caller may still see it. */
  async function readable(c: Context, runID: string) {
    const actor = Middleware.actorOf(c)
    const key = Middleware.agentKeyOf(c)
    const run = await store.get(runID)
    if (!run) return undefined
    const allowed = key
      ? run.origin?.kind === "agent_key" && run.origin.keyID === key.id
      : app.workspaces.mayReadRun(run, actor)
    return allowed ? run : undefined
  }

  async function openWaits(runID: string) {
    return (await store.waits({ runID, status: "pending" })).filter(isOpen)
  }

  function stream(c: Context, run: Run.Info, client: Client, after: number) {
    const actor = Middleware.actorOf(c)
    return EventFeed.response(c.req.raw, async (send, disconnected) => {
      const output = AgUi.single((event) => send(event))
      let seen = 0
      await AgUiStream.follow(app, run, actor, disconnected, {
        client: { threadId: client.threadID, runId: client.clientRunID },
        unattended:
          run.origin?.kind === "agent_key" &&
          app.settings.get().unattended.onAsk === "reject" &&
          !app.agentRecords.get(run.agentID)?.ownerID,
        behind: () => seen <= after,
        write(items, event) {
          if ("seq" in event) seen = event.seq
          // A live-only event has no place in the log: it is new to a client that is past `after`.
          if (seen > after) items.forEach(output.push)
        },
      })
      output.flush()
    })
  }
}

type Client = { caller: string; threadID: string; clientRunID: string; digest: string }

const isOpen = (wait: Wait.Info) => wait.status === "pending" && Date.parse(wait.expiresAt) > Date.now()

/** What a client may not bring: tools run on the server, and Yellow Duck reads no state or context from it. */
function unsupportedOf(input: AgUi.Input) {
  const empty = (value: unknown) =>
    value === undefined || value === null || (typeof value === "object" && Object.keys(value).length === 0)
  return [
    ...(input.tools?.length
      ? [{ path: ["tools"], message: "Client-side tools are not supported: send no tools" }]
      : []),
    ...(input.context?.length ? [{ path: ["context"], message: "Context is not supported: send none" }] : []),
    ...(empty(input.state) ? [] : [{ path: ["state"], message: "Shared state is not supported: send none" }]),
  ]
}

/** The text of the message being sent now. Earlier ones are the client's copy of a history the server keeps. */
function newMessage(messages: AgUi.Input["messages"]): string | undefined {
  const last = messages.at(-1)
  if (last?.role !== "user") return undefined
  const content = last.content
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : content
  if (!Array.isArray(parts)) return undefined
  if (!parts.every((part) => part?.type === "text" && typeof part.text === "string")) return undefined
  const text = parts
    .map((part) => part.text as string)
    .join("\n")
    .trim()
  return text && !text.includes("\u0000") ? text : undefined
}

function digestOf(value: unknown) {
  return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex")
}

function unknown(interruptID: string) {
  return Http.error("bad_request", `Unknown interrupt '${interruptID}'`)
}

function conflict(field: string, message: string) {
  return Http.conflict([{ path: [field], message }], undefined)
}
