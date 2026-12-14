export * as Client from "./client"

import type { z } from "zod"

import { Api } from "./api"
import type { Chat } from "./chat"
import { ErrorBody } from "./error"
import { Event } from "./event"
import type { Permission } from "./permission"
import type { Run } from "./run"
import type { Session } from "./session"
import { Sse } from "./sse"

export interface Options {
  /** Server origin. Empty means the current site, which is how the web app reaches it through Next. */
  baseUrl?: string
  fetch?: typeof fetch
}

export class Error extends globalThis.Error {
  override name = "ClientError"
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

type Route = { method: string; path: string }
type Init = { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; signal?: AbortSignal }

/** A typed client for every route in Api. Validates what the server sends back. */
export function create(options: Options = {}) {
  const baseUrl = options.baseUrl ?? ""
  const doFetch = options.fetch ?? fetch

  async function send(route: Route, init: Init = {}) {
    const query = init.query ? `?${new URLSearchParams(init.query)}` : ""
    const response = await doFetch(baseUrl + Api.path(route.path, init.params) + query, {
      method: route.method,
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    })
    if (response.ok) return response
    const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
    throw new Error(
      response.status,
      body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
    )
  }

  async function read<T>(response: Response, schema: z.ZodType<T>) {
    return schema.parse(await response.json())
  }

  return {
    health: async () => read(await send(Api.routes.health.get), Api.routes.health.get.response),

    agent: {
      list: async () => read(await send(Api.routes.agent.list), Api.routes.agent.list.response),
    },

    chat: {
      send: async (input: Chat.Input) =>
        read(await send(Api.routes.chat.send, { body: input }), Api.routes.chat.send.response),
      reset: async () => void (await send(Api.routes.chat.reset)),
    },

    run: {
      list: async () => read(await send(Api.routes.run.list), Api.routes.run.list.response),
      get: async (runID: string) =>
        read(await send(Api.routes.run.get, { params: { runID } }), Api.routes.run.get.response),
      /** Starts a run on the server and returns at once. Follow it with `events`. */
      create: async (input: Run.CreateInput) =>
        read(await send(Api.routes.run.create, { body: input }), Api.routes.run.create.response),
      cancel: async (runID: string) => void (await send(Api.routes.run.cancel, { params: { runID } })),

      /**
       * Calls `onEvent` for every event after `after` (0 = from the start), then for live ones, until the run
       * finishes. Aborting `signal` only stops listening: the run keeps going on the server.
       */
      async events(
        runID: string,
        handlers: { after?: number; onEvent: (event: Event.Streamed) => void; signal?: AbortSignal },
      ) {
        const response = await send(Api.routes.run.events, {
          params: { runID },
          query: { after: String(handlers.after ?? 0) },
          signal: handlers.signal,
        })
        if (!response.body) throw new Error(response.status, "The server sent no stream")
        const push = Sse.parser()
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          push(chunk.value)
            .map((data) => Event.Streamed.safeParse(JSON.parse(data)))
            .forEach((parsed) => parsed.success && handlers.onEvent(parsed.data))
        }
      },
    },

    session: {
      list: async () => read(await send(Api.routes.session.list), Api.routes.session.list.response),
      create: async (input: Session.CreateInput = {}) =>
        read(await send(Api.routes.session.create, { body: input }), Api.routes.session.create.response),
      get: async (sessionID: string) =>
        read(await send(Api.routes.session.get, { params: { sessionID } }), Api.routes.session.get.response),
    },

    permission: {
      list: async () => read(await send(Api.routes.permission.list), Api.routes.permission.list.response),
      reply: async (requestID: string, reply: Permission.Reply, message?: string, remember?: boolean) =>
        void (await send(Api.routes.permission.reply, { params: { requestID }, body: { reply, message, remember } })),
      rules: async () => read(await send(Api.routes.permission.rules), Api.routes.permission.rules.response),
      forget: async (ruleID: string) => void (await send(Api.routes.permission.forget, { params: { ruleID } })),
    },
  }
}
export type Client = ReturnType<typeof create>
