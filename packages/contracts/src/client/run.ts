export * as RunClient from "./run"

import type { z } from "zod"

import { AgUi } from "../ag-ui"
import { Api } from "../api"
import type { Artifact } from "../artifact"
import { Event } from "../event"
import type { Permission } from "../permission"
import type { Run } from "../run"
import type { Score } from "../score"
import type { Session } from "../session"
import type { TaskList } from "../task-list"
import { Sse } from "../sse"
import type { Inbox } from "../inbox"
import type { Wait } from "../wait"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  /** One event stream. True when it ended by itself, false when `accept` refused an event and it was dropped. */
  async function readStream(
    route: typeof Api.routes.run.events | typeof Api.routes.run.agUi,
    runID: string,
    after: number,
    accept: (data: unknown, id?: string) => boolean,
    signal?: AbortSignal,
  ) {
    const response = await send(route, {
      params: { runID },
      query: { after: String(after) },
      signal,
    })
    if (!response.body) throw new ClientTransport.Error(response.status, "The server sent no stream")
    const push = Sse.parserFrames()
    const decoder = new TextDecoder()
    const reader = response.body.getReader()
    try {
      while (true) {
        const chunk = await reader.read()
        const text = chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
        if (text && !push(text).every((frame) => accept(JSON.parse(frame.data), frame.id))) {
          void reader.cancel().catch(() => undefined)
          return false
        }
        if (chunk.done) return true
      }
    } catch (error) {
      // The source may reject or never settle cancellation; neither should delay the original error.
      void reader.cancel().catch(() => undefined)
      throw error
    } finally {
      reader.releaseLock()
    }
  }

  async function readEvents(runID: string, after: number, accept: (data: unknown) => boolean, signal?: AbortSignal) {
    return readStream(Api.routes.run.events, runID, after, (data) => accept(data), signal)
  }

  return {
    artifact: {
      list: async (query: Artifact.ListQuery = {}) =>
        read(
          await send(Api.routes.artifact.list, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.artifact.list.response,
        ),
      /** Creates a signed, expiring download URL for one artifact. */
      link: async (artifactID: string, input: Artifact.LinkInput = {}) =>
        read(
          await send(Api.routes.artifact.link, { params: { artifactID }, body: input }),
          Api.routes.artifact.link.response,
        ),
      /** Public signed download; no authentication is needed when given a valid token. */
      download: async (artifactID: string, token: string, signal?: AbortSignal) =>
        send(Api.routes.artifact.download, { params: { artifactID }, query: { token }, signal }),
    },

    run: {
      /** One page, newest first. Pass `nextCursor` back as `cursor` for the older ones. */
      list: async (query: Run.ListQuery = {}) =>
        read(
          await send(Api.routes.run.list, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.run.list.response,
        ),
      get: async (runID: string) =>
        read(await send(Api.routes.run.get, { params: { runID } }), Api.routes.run.get.response),
      artifacts: async (runID: string, signal?: AbortSignal) =>
        read(await send(Api.routes.run.artifacts, { params: { runID }, signal }), Api.routes.run.artifacts.response),
      /** Downloads an artifact, optionally selecting a version of the same filename in the run's workspace. */
      download: (
        runID: string,
        artifactID: string,
        options?: AbortSignal | { version?: number; signal?: AbortSignal },
      ) => {
        const resolved = options instanceof AbortSignal ? { signal: options } : (options ?? {})
        return send(Api.routes.run.download, {
          params: { runID, artifactID },
          ...(resolved.version === undefined ? {} : { query: { version: resolved.version } }),
          signal: resolved.signal,
        })
      },
      /** Starts a run on the server and returns at once. Chat and Studio follow it with `agUi`. */
      create: async (input: Run.CreateInput) =>
        read(await send(Api.routes.run.create, { body: input }), Api.routes.run.create.response),
      appView: async (runID: string, callID: string) =>
        read(await send(Api.routes.run.appView, { params: { runID, callID } }), Api.routes.run.appView.response),
      appCall: async (runID: string, callID: string, input: z.input<typeof Api.routes.run.appCall.body>) =>
        read(
          await send(Api.routes.run.appCall, { params: { runID, callID }, body: input }),
          Api.routes.run.appCall.response,
        ),
      cancel: async (runID: string) => void (await send(Api.routes.run.cancel, { params: { runID } })),
      audit: async (runID: string) =>
        read(await send(Api.routes.run.audit, { params: { runID } }), Api.routes.run.audit.response),
      auditExport: async (runID: string) =>
        read(await send(Api.routes.run.auditExport, { params: { runID } }), Api.routes.run.auditExport.response),
      writes: async (runID: string) =>
        read(await send(Api.routes.run.writes, { params: { runID } }), Api.routes.run.writes.response),
      review: async (runID: string, writeID: string, input: z.input<typeof Api.routes.run.review.body>) =>
        read(
          await send(Api.routes.run.review, { params: { runID, writeID }, body: input }),
          Api.routes.run.review.response,
        ),
      /** Answers a pending `ask_user` question, or queues a follow-up message for a running run. */
      input: async (runID: string, input: z.input<typeof Api.routes.run.input.body>) =>
        void (await send(Api.routes.run.input, { params: { runID }, body: input })),
      scores: async (runID: string) =>
        read(await send(Api.routes.run.scores, { params: { runID } }), Api.routes.run.scores.response),
      labelScore: async (runID: string, scoreID: string, input: Score.LabelInput) =>
        read(
          await send(Api.routes.run.labelScore, { params: { runID, scoreID }, body: input }),
          Api.routes.run.labelScore.response,
        ),
      evaluations: async (runID: string) =>
        read(await send(Api.routes.run.evaluations, { params: { runID } }), Api.routes.run.evaluations.response),
      exampleDraft: async (runID: string) =>
        read(await send(Api.routes.run.exampleDraft, { params: { runID } }), Api.routes.run.exampleDraft.response),
      shareExample: async (runID: string, input: z.input<typeof Api.routes.run.shareExample.body>) =>
        read(
          await send(Api.routes.run.shareExample, { params: { runID }, body: input }),
          Api.routes.run.shareExample.response,
        ),
      feedback: async (runID: string, input: z.input<typeof Api.routes.run.feedback.body>) =>
        read(await send(Api.routes.run.feedback, { params: { runID }, body: input }), Api.routes.run.feedback.response),
      /**
       * Calls `onEvent` for every event after `after` (0 = from the start), then for live ones, until the run
       * finishes. Stored events arrive once each and in `seq` order with none missing: a repeat is skipped, and a gap
       * opens the stream again from the last event delivered. Aborting `signal` only stops listening: the run keeps
       * going on the server.
       */
      async events(
        runID: string,
        handlers: { after?: number; onEvent: (event: Event.Streamed) => void; signal?: AbortSignal },
      ) {
        let last = handlers.after ?? 0
        /** The `last` a gap was already refetched from, so a server that cannot fill it does not loop. */
        let refetched: number | undefined
        /** False for a stored event that would skip one. */
        const accept = (data: unknown) => {
          const seq = (data as { seq?: unknown } | null)?.seq
          // Order goes by `seq` alone, so an event type newer than this client is not taken for a gap.
          if (typeof seq === "number") {
            if (seq <= last) return true
            if (seq > last + 1) return false
            last = seq
          }
          const parsed = Event.Streamed.safeParse(data)
          if (parsed.success) handlers.onEvent(parsed.data)
          return true
        }
        while (!(await readEvents(runID, last, accept, handlers.signal))) {
          if (refetched === last) throw new globalThis.Error(`Run ${runID}: event ${last + 1} is missing`)
          refetched = last
        }
      },
      /**
       * Follows the run's AG-UI stream. `after` is the expansion sequence from the SSE `id`. Interrupt finishes do
       * not end the Yellow Duck run; the caller reconnects after a reply. Aborting only stops listening.
       */
      async agUi(
        runID: string,
        handlers: { after?: number; onEvent: (frame: AgUi.Frame) => void; signal?: AbortSignal },
      ) {
        let last = handlers.after ?? 0
        let refetched: number | undefined
        const accept = (data: unknown, id?: string) => {
          const seq = id !== undefined && /^\d+$/.test(id) ? Number(id) : undefined
          if (seq !== undefined) {
            if (seq <= last) return true
            if (seq > last + 1) return false
            last = seq
          }
          const parsed = AgUi.Info.safeParse(data)
          if (parsed.success) handlers.onEvent({ ...(seq === undefined ? {} : { seq }), event: parsed.data })
          return true
        }
        while (!(await readStream(Api.routes.run.agUi, runID, last, accept, handlers.signal))) {
          if (refetched === last) throw new globalThis.Error(`Run ${runID}: AG-UI event ${last + 1} is missing`)
          refetched = last
        }
      },
    },

    session: {
      list: async (query: Session.ListQuery = {}) =>
        read(
          await send(Api.routes.session.list, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.session.list.response,
        ),
      create: async (input: Session.CreateInput = {}) =>
        read(await send(Api.routes.session.create, { body: input }), Api.routes.session.create.response),
      get: async (sessionID: string) =>
        read(await send(Api.routes.session.get, { params: { sessionID } }), Api.routes.session.get.response),
      update: async (sessionID: string, input: Session.UpdateInput) =>
        read(
          await send(Api.routes.session.update, { params: { sessionID }, body: input }),
          Api.routes.session.update.response,
        ),
      tasks: async (sessionID: string) =>
        read(await send(Api.routes.session.tasks, { params: { sessionID } }), Api.routes.session.tasks.response),
      /** Replaces the task list; a 409 `ClientError` carries the current one when `input.revision` is old. */
      saveTasks: async (sessionID: string, input: TaskList.EditInput) =>
        read(
          await send(Api.routes.session.saveTasks, { params: { sessionID }, body: input }),
          Api.routes.session.saveTasks.response,
        ),
      remove: async (sessionID: string) => void (await send(Api.routes.session.remove, { params: { sessionID } })),
      /** Starts a new branch of the session at one of its turns, and keeps the session. */
      branch: async (sessionID: string, input: Session.BranchInput) =>
        read(
          await send(Api.routes.session.branch, { params: { sessionID }, body: input }),
          Api.routes.session.branch.response,
        ),
      /** Uploads a file into the session workspace; use the returned artifact ID as a run attachment. */
      upload: async (sessionID: string, file: Blob, name: string) =>
        read(
          await send(Api.routes.session.upload, { params: { sessionID }, file, fileName: name }),
          Api.routes.session.upload.response,
        ),
    },

    wait: {
      list: async (runID?: string) =>
        read(await send(Api.routes.wait.list, { query: runID ? { runID } : undefined }), Api.routes.wait.list.response),
      get: async (waitID: string) =>
        read(await send(Api.routes.wait.get, { params: { waitID } }), Api.routes.wait.get.response),
      /** The stored decision of a request that is closed. Undefined while it is pending, or when it cannot be read. */
      settled: async (waitID: string) => {
        const wait = await send(Api.routes.wait.get, { params: { waitID } })
          .then((response) => read(response, Api.routes.wait.get.response))
          .catch(() => undefined)
        return wait?.status === "pending" ? undefined : wait
      },
      reply: async (waitID: string, reply: Wait.Reply) =>
        read(await send(Api.routes.wait.reply, { params: { waitID }, body: reply }), Api.routes.wait.reply.response),
    },

    inbox: {
      list: async (query?: Inbox.Query) =>
        read(
          await send(Api.routes.inbox.list, {
            query: query ? ClientTransport.definedNumbers(query) : undefined,
          }),
          Api.routes.inbox.list.response,
        ),
      count: async () => read(await send(Api.routes.inbox.count), Api.routes.inbox.count.response),
      get: async (itemID: string) =>
        read(await send(Api.routes.inbox.get, { params: { itemID } }), Api.routes.inbox.get.response),
      read: async (itemID: string) =>
        read(await send(Api.routes.inbox.read, { params: { itemID } }), Api.routes.inbox.read.response),
    },

    permission: {
      list: async () => read(await send(Api.routes.permission.list), Api.routes.permission.list.response),
      reply: async (
        requestID: string,
        reply: Permission.Reply,
        message?: string,
        remember?: boolean,
        edit?: Permission.Edit,
      ) =>
        void (await send(Api.routes.permission.reply, {
          params: { requestID },
          body: { reply, message, remember, edit },
        })),
      rules: async () => read(await send(Api.routes.permission.rules), Api.routes.permission.rules.response),
      forget: async (ruleID: string) => void (await send(Api.routes.permission.forget, { params: { ruleID } })),
    },
  }
}
