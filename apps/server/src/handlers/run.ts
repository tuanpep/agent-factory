import { Api } from "@xone/contracts/api"
import { Engine } from "@xone/agent/engine"
import type { Assistant } from "@xone/expense/assistant"

import { EventFeed } from "../event-feed"
import { Http } from "../http"

type WithRunID = Request & { params: { runID: string } }

export function runHandlers(assistant: Assistant.Assistant) {
  const engine = assistant.engine
  return {
    [Api.routes.run.list.path]: {
      GET: () => Http.json(engine.store.list()),
      /** Starts a run that lives on the server, and answers at once. */
      POST: async (req: Request) => {
        const input = await Http.body(req, Api.routes.run.create.body)
        if ("response" in input) return input.response
        if (input.data.agent !== undefined && !engine.agents.get(input.data.agent))
          return Http.error("bad_request", `Unknown agent '${input.data.agent}'`)
        if (input.data.sessionID !== undefined && !engine.getSession(input.data.sessionID))
          return Http.error("not_found", "No session with that ID")
        // A session's agent mismatch, or a previous run still going, is the caller's to fix.
        try {
          return Http.json(engine.start(input.data), 201)
        } catch (cause) {
          if (cause instanceof Engine.ConflictError || cause instanceof Engine.UnknownError) {
            return Http.error("bad_request", cause.message)
          }
          throw cause
        }
      },
    },

    [Api.routes.run.get.path]: {
      GET: (req: WithRunID) => {
        const info = engine.store.get(req.params.runID)
        return info ? Http.json(info) : Http.error("not_found", "No run with that ID")
      },
    },

    /** Replays stored events after `after` (or Last-Event-ID), follows live ones, and ends with run.finished. */
    [Api.routes.run.events.path]: {
      GET: (req: WithRunID) => {
        const runID = req.params.runID
        if (!engine.store.get(runID)) return Http.error("not_found", "No run with that ID")
        const after = Number(new URL(req.url).searchParams.get("after") ?? req.headers.get("Last-Event-ID") ?? 0)
        return EventFeed.response(req, (send, disconnected) => follow(runID, after, send, disconnected))
      },
    },

    [Api.routes.run.cancel.path]: {
      POST: (req: WithRunID) =>
        engine.cancel(req.params.runID) ? Http.empty() : Http.error("not_found", "No running run with that ID"),
    },
  }

  function follow(runID: string, after: number, send: (data: unknown, id?: number) => void, disconnected: AbortSignal) {
    return new Promise<void>((resolve) => {
      const state = { done: false, unsubscribe: () => {} }
      const finish = () => {
        if (state.done) return
        state.done = true
        state.unsubscribe()
        resolve()
      }
      // Replay happens inside subscribe, so `finish` may already have run when it returns.
      const unsubscribe = engine.subscribe(runID, after, (event) => {
        // Live-only events have no seq, so they get no `id:` line and cannot be resumed from.
        send(event, "seq" in event ? event.seq : undefined)
        if (event.type === "run.finished") finish()
      })
      state.unsubscribe = () => void unsubscribe()
      if (state.done) return unsubscribe()
      // A finished run replayed from after its end has nothing more to send.
      if (!engine.isActive(runID)) return finish()
      disconnected.addEventListener("abort", finish, { once: true })
    })
  }
}
