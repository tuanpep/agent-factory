export * as Client from "./client"

import type { z } from "zod"

import type { AgentSpec } from "./agent-spec"
import { Api } from "./api"
import { ErrorBody } from "./error"
import { Event } from "./event"
import type { Permission } from "./permission"
import type { Registry } from "./registry"
import type { Run } from "./run"
import type { Session } from "./session"
import { Sse } from "./sse"

export interface Options {
  /** Server origin. Empty means the current site, which is how the sites reach it through Next. */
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
type Init = {
  params?: Record<string, string>
  query?: Record<string, string>
  body?: unknown
  /** Sent as is, with its own type, instead of as JSON. */
  file?: Blob
  fileName?: string
  signal?: AbortSignal
}

/** A typed client for every route in Api. Validates what the server sends back. */
export function create(options: Options = {}) {
  const baseUrl = options.baseUrl ?? ""
  const doFetch = options.fetch ?? fetch

  async function send(route: Route, init: Init = {}) {
    const query = init.query ? `?${new URLSearchParams(init.query)}` : ""
    const json = init.body !== undefined
    const response = await doFetch(baseUrl + Api.path(route.path, init.params) + query, {
      method: route.method,
      headers: init.file
        ? {
            "Content-Type": init.file.type || "application/octet-stream",
            [Api.FILE_NAME_HEADER]: encodeURIComponent(init.fileName ?? "file"),
          }
        : json
          ? { "Content-Type": "application/json" }
          : undefined,
      body: init.file ?? (json ? JSON.stringify(init.body) : undefined),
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
      /** Fields left out take the spec's defaults. */
      create: async (input: z.input<typeof AgentSpec.Input>) =>
        read(await send(Api.routes.agent.create, { body: input }), Api.routes.agent.create.response),
      get: async (agentID: string) =>
        read(await send(Api.routes.agent.get, { params: { agentID } }), Api.routes.agent.get.response),
      update: async (agentID: string, input: z.input<typeof AgentSpec.Input>) =>
        read(
          await send(Api.routes.agent.update, { params: { agentID }, body: input }),
          Api.routes.agent.update.response,
        ),
      remove: async (agentID: string) => void (await send(Api.routes.agent.remove, { params: { agentID } })),
      specs: async () => read(await send(Api.routes.agent.specs), Api.routes.agent.specs.response),
    },

    catalog: {
      packs: async () => read(await send(Api.routes.catalog.packs), Api.routes.catalog.packs.response),
    },

    registry: {
      list: async (query: Registry.ListQuery = {}) =>
        read(await send(Api.routes.registry.list, { query: defined(query) }), Api.routes.registry.list.response),
      /** Fields left out take the item's defaults. */
      create: async (input: z.input<typeof Registry.Input>) =>
        read(await send(Api.routes.registry.create, { body: input }), Api.routes.registry.create.response),
      get: async (itemID: string) =>
        read(await send(Api.routes.registry.get, { params: { itemID } }), Api.routes.registry.get.response),
      update: async (itemID: string, input: z.input<typeof Registry.Input>) =>
        read(
          await send(Api.routes.registry.update, { params: { itemID }, body: input }),
          Api.routes.registry.update.response,
        ),
      remove: async (itemID: string) => void (await send(Api.routes.registry.remove, { params: { itemID } })),
      usage: async (itemID: string) =>
        read(await send(Api.routes.registry.usage, { params: { itemID } }), Api.routes.registry.usage.response),
      test: async (itemID: string) =>
        read(await send(Api.routes.registry.test, { params: { itemID } }), Api.routes.registry.test.response),
      categories: async () => read(await send(Api.routes.registry.categories), Api.routes.registry.categories.response),
      /** Attaches a file to a skill. `name` keeps the extension, which decides how its text is read. */
      upload: async (itemID: string, file: Blob, name: string) =>
        read(
          await send(Api.routes.registry.upload, { params: { itemID }, file, fileName: name }),
          Api.routes.registry.upload.response,
        ),
      download: async (itemID: string, fileID: string) =>
        (await send(Api.routes.registry.download, { params: { itemID, fileID } })).blob(),
      fileText: async (itemID: string, fileID: string) =>
        read(
          await send(Api.routes.registry.fileText, { params: { itemID, fileID } }),
          Api.routes.registry.fileText.response,
        ),
      removeFile: async (itemID: string, fileID: string) =>
        void (await send(Api.routes.registry.removeFile, { params: { itemID, fileID } })),
    },

    settings: {
      ceiling: async () => read(await send(Api.routes.settings.ceiling), Api.routes.settings.ceiling.response),
      setCeiling: async (input: Registry.Ceiling) =>
        read(await send(Api.routes.settings.setCeiling, { body: input }), Api.routes.settings.setCeiling.response),
    },

    run: {
      list: async () => read(await send(Api.routes.run.list), Api.routes.run.list.response),
      get: async (runID: string) =>
        read(await send(Api.routes.run.get, { params: { runID } }), Api.routes.run.get.response),
      artifacts: async (runID: string, signal?: AbortSignal) =>
        read(await send(Api.routes.run.artifacts, { params: { runID }, signal }), Api.routes.run.artifacts.response),
      download: (runID: string, artifactID: string, signal?: AbortSignal) =>
        send(Api.routes.run.download, { params: { runID, artifactID }, signal }),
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
      update: async (sessionID: string, input: Session.UpdateInput) =>
        read(
          await send(Api.routes.session.update, { params: { sessionID }, body: input }),
          Api.routes.session.update.response,
        ),
      remove: async (sessionID: string) => void (await send(Api.routes.session.remove, { params: { sessionID } })),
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

/** Query values without the unset ones, so `undefined` never reaches the URL. */
function defined(query: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined))
}
