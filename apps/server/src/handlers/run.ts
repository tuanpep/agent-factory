import { Api } from "@xone/contracts/api"
import { Engine } from "@xone/agent/engine"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { EventFeed } from "../event-feed"
import { Http } from "../http"

export function runHandlers(app: Builder.Info) {
  const engine = app.engine
  return (
    new Hono()
      .get(Api.routes.run.list.path, async () => Http.json(await engine.store.list()))
      /** Starts a run that lives on the server, and answers at once. */
      .post(Api.routes.run.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.run.create.body)
        if ("response" in input) return input.response
        if (input.data.sessionID !== undefined && !(await engine.getSession(input.data.sessionID)))
          return Http.error("not_found", "No session with that ID")
        // A session's agent mismatch, or a previous run still going, is the caller's to fix.
        try {
          return Http.json(await engine.start(input.data), 201)
        } catch (cause) {
          if (cause instanceof Engine.ConflictError || cause instanceof Engine.UnknownError) {
            return Http.error("bad_request", cause.message)
          }
          throw cause
        }
      })
      .get(Api.routes.run.get.path, async (c) => {
        const info = await engine.store.get(c.req.param("runID"))
        return info ? Http.json(info) : Http.error("not_found", "No run with that ID")
      })
      /** Replays stored events after `after` (or Last-Event-ID), follows live ones, and ends with run.finished. */
      .get(Api.routes.run.events.path, async (c) => {
        const runID = c.req.param("runID")
        if (!(await engine.store.get(runID))) return Http.error("not_found", "No run with that ID")
        const after = Number(c.req.query("after") ?? c.req.header("Last-Event-ID") ?? 0)
        return EventFeed.response(c.req.raw, (send, disconnected) => follow(runID, after, send, disconnected))
      })
      .post(Api.routes.run.cancel.path, (c) =>
        engine.cancel(c.req.param("runID")) ? Http.empty() : Http.error("not_found", "No running run with that ID"),
      )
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
