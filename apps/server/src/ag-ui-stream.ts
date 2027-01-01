export * as AgUiStream from "./ag-ui-stream"

import { EventSchemas } from "@ag-ui/core/schemas"
import type { Builder } from "@xone/builder/builder"
import { Evidence } from "@xone/builder/evidence"
import { AgUi } from "@xone/contracts/ag-ui"
import type { Auth } from "@xone/contracts/auth"
import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"

export interface Sink {
  /** The client's IDs, when it started or resumed the run over AG-UI. */
  client?: { threadId: string; runId: string }
  /** The run answers its own asks, being unattended, so an interrupt it reports is not one to stop on. */
  unattended?: boolean
  /** Whether everything reported so far is what the client already has. */
  behind: () => boolean
  /** The AG-UI events of one run event, those the client already has included. */
  write: (events: AgUi.Info[], source: Event.Streamed) => void
}

/**
 * Follows a run as AG-UI events from its first one. Resolves when the run is finished, when it stops on an interrupt
 * the client has not seen, or when the client goes away. Following never cancels the run.
 */
export async function follow(
  app: Builder.Info,
  run: Run.Info,
  actor: Auth.Actor,
  disconnected: AbortSignal,
  sink: Sink,
) {
  const engine = app.engine
  const ended = Promise.withResolvers<void>()
  disconnected.addEventListener("abort", () => ended.resolve(), { once: true })
  const translator = AgUi.translator(run, sink.client)
  // Checking access is asynchronous: events are chained so they leave in the order they arrived.
  let sending = Promise.resolve()
  const unsubscribe = await engine.subscribe(run.id, 0, (event) => {
    sending = sending
      .then(async () => {
        const shown = await Evidence.event(event, (citations) => app.knowledge.resolveCitations(citations, actor))
        const waitID = AgUi.waitID(shown)
        const wait = waitID === undefined ? undefined : await engine.store.getWait(waitID)
        sink.write(
          translator.push(shown, wait).map((item) => EventSchemas.parse(item) as AgUi.Info),
          shown,
        )
        if (await over()) ended.resolve()
      })
      // Nothing is sent unchecked: the stream ends and the client resumes from the last event it got.
      .catch(() => ended.resolve())
  })
  void sending
    .then(async () => {
      if (disconnected.aborted || (await over())) return ended.resolve()
      if (!engine.isActive(run.id) && !engine.isFollowing(run.id)) ended.resolve()
    })
    .catch(() => ended.resolve())
  await ended.promise
  unsubscribe()

  /**
   * A finished run ends the stream, and so does an interrupt once it names every pending wait: a wait is stored before
   * it is published, so one not yet named is still on its way, as is the reply to one already decided. A client that
   * already saw the interrupt stays connected until the reply.
   */
  async function over() {
    if (!translator.closed) return false
    if (!translator.waiting) return true
    if (sink.behind() || sink.unattended) return false
    const pending = (await engine.store.waits({ runID: run.id, status: "pending" })).filter(
      (wait) => Date.parse(wait.expiresAt) > Date.now(),
    )
    return pending.length > 0 && pending.every((wait) => translator.asked(wait.id))
  }
}
