export * as Client from "./client"

import type { z } from "zod"

import type { AgentSpec } from "./agent-spec"
import { Api } from "./api"
import type { Artifact } from "./artifact"
import type { Audit } from "./audit"
import type { Catalog } from "./catalog"
import { ErrorBody } from "./error"
import { Event } from "./event"
import { Channel } from "./channel"
import { Integration } from "./integration"
import type { Knowledge } from "./knowledge"
import type { Memory } from "./memory"
import type { Permission } from "./permission"
import type { Registry } from "./registry"
import type { Run } from "./run"
import type { Score } from "./score"
import type { Search } from "./search"
import type { Session } from "./session"
import { Sse } from "./sse"
import type { ToolboxReview } from "./toolbox-review"
import type { Usage } from "./usage"
import type { Wait } from "./wait"

export interface Options {
  /** Server origin. Empty means the current site, which is how the sites reach it through Next. */
  baseUrl?: string
  fetch?: typeof fetch
  /** Bearer token sent with every request when set. */
  token?: string
}

/** A manifest export as the server sends it: its encoded file bytes, media type and file name. */
export interface ExportedFile {
  content: Uint8Array
  contentType: string
  filename: string | undefined
}

export class Error extends globalThis.Error {
  override name = "ClientError"
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: ErrorBody.Field[],
    readonly current?: unknown,
  ) {
    super(message)
  }
}

type Route = { method: string; path: string }
type Init = {
  params?: Record<string, string>
  query?: Record<string, string | number | undefined>
  body?: unknown
  /** Sent as is, with its own type, instead of as JSON. */
  file?: Blob
  fileName?: string
  signal?: AbortSignal
  headers?: Record<string, string>
}

/** A typed client for every route in Api. Validates what the server sends back. */
export function create(options: Options = {}) {
  const baseUrl = options.baseUrl ?? ""
  const doFetch = options.fetch ?? fetch

  async function send(route: Route, init: Init = {}) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(init.query ?? {})) if (value !== undefined) params.set(key, String(value))
    const query = params.size ? `?${params}` : ""
    const json = init.body !== undefined
    const headers: Record<string, string> = init.file
      ? {
          "Content-Type": init.file.type || "application/octet-stream",
          [Api.FILE_NAME_HEADER]: encodeURIComponent(init.fileName ?? "file"),
        }
      : json
        ? { "Content-Type": "application/json" }
        : {}
    Object.assign(headers, init.headers)
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    const response = await doFetch(baseUrl + Api.path(route.path, init.params) + query, {
      method: route.method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: init.file ?? (json ? JSON.stringify(init.body) : undefined),
      signal: init.signal,
    })
    if (response.ok) return response
    const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
    throw new Error(
      response.status,
      body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
      body.success ? body.data.error.fields : undefined,
      body.success ? body.data.error.current : undefined,
    )
  }

  async function read<T>(response: Response, schema: z.ZodType<T>) {
    return schema.parse(await response.json())
  }

  /** One event stream. True when it ended by itself, false when `accept` refused an event and it was dropped. */
  async function readEvents(runID: string, after: number, accept: (data: unknown) => boolean, signal?: AbortSignal) {
    const response = await send(Api.routes.run.events, {
      params: { runID },
      query: { after: String(after) },
      signal,
    })
    if (!response.body) throw new Error(response.status, "The server sent no stream")
    const push = Sse.parser()
    const decoder = new TextDecoder()
    const reader = response.body.getReader()
    try {
      while (true) {
        const chunk = await reader.read()
        const text = chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
        if (text && !push(text).every((data) => accept(JSON.parse(data)))) {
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

  return {
    health: async () => read(await send(Api.routes.health.get), Api.routes.health.get.response),

    auth: {
      me: async () => read(await send(Api.routes.auth.me), Api.routes.auth.me.response),
      login: async (input: z.input<typeof Api.routes.auth.login.body>) =>
        read(await send(Api.routes.auth.login, { body: input }), Api.routes.auth.login.response),
      logout: async () => void (await send(Api.routes.auth.logout)),
      sessions: async () => read(await send(Api.routes.auth.sessions), Api.routes.auth.sessions.response),
      revokeSession: async (sessionID: string) =>
        void (await send(Api.routes.auth.revokeSession, { params: { sessionID } })),
      revokeOtherSessions: async () => void (await send(Api.routes.auth.revokeOtherSessions)),
      password: async (input: z.input<typeof Api.routes.auth.password.body>) =>
        read(await send(Api.routes.auth.password, { body: input }), Api.routes.auth.password.response),
      ssoProviders: async () => read(await send(Api.routes.auth.ssoProviders), Api.routes.auth.ssoProviders.response),
      ssoStart: async (input: z.input<typeof Api.routes.auth.ssoStart.body>) =>
        read(await send(Api.routes.auth.ssoStart, { body: input }), Api.routes.auth.ssoStart.response),
      identities: async () => read(await send(Api.routes.auth.identities), Api.routes.auth.identities.response),
      unlinkIdentity: async (provider: string, subject: string) =>
        void (await send(Api.routes.auth.unlinkIdentity, { body: { provider, subject } })),
      forgotPassword: async (input: z.input<typeof Api.routes.auth.forgotPassword.body>) =>
        read(await send(Api.routes.auth.forgotPassword, { body: input }), Api.routes.auth.forgotPassword.response),
      acceptInvite: async (input: z.input<typeof Api.routes.auth.acceptInvite.body>) =>
        read(await send(Api.routes.auth.acceptInvite, { body: input }), Api.routes.auth.acceptInvite.response),
      acceptReset: async (input: z.input<typeof Api.routes.auth.acceptReset.body>) =>
        read(await send(Api.routes.auth.acceptReset, { body: input }), Api.routes.auth.acceptReset.response),
    },

    token: {
      list: async () => read(await send(Api.routes.token.list), Api.routes.token.list.response),
      create: async (input: z.input<typeof Api.routes.token.create.body>) =>
        read(await send(Api.routes.token.create, { body: input }), Api.routes.token.create.response),
      revoke: async (tokenID: string) => void (await send(Api.routes.token.revoke, { params: { tokenID } })),
    },

    user: {
      list: async () => read(await send(Api.routes.user.list), Api.routes.user.list.response),
      invite: async (input: z.input<typeof Api.routes.user.invite.body>) =>
        read(await send(Api.routes.user.invite, { body: input }), Api.routes.user.invite.response),
      update: async (userID: string, input: z.input<typeof Api.routes.user.update.body>) =>
        read(await send(Api.routes.user.update, { params: { userID }, body: input }), Api.routes.user.update.response),
      resetLink: async (userID: string) =>
        read(await send(Api.routes.user.resetLink, { params: { userID } }), Api.routes.user.resetLink.response),
      remove: async (userID: string) => void (await send(Api.routes.user.remove, { params: { userID } })),
      service: async (input: z.input<typeof Api.routes.user.service.body>) =>
        read(await send(Api.routes.user.service, { body: input }), Api.routes.user.service.response),
    },

    runAs: {
      list: async () => read(await send(Api.routes.runAs.list), Api.routes.runAs.list.response),
      grant: async (input: z.input<typeof Api.routes.runAs.grant.body>) =>
        read(await send(Api.routes.runAs.grant, { body: input }), Api.routes.runAs.grant.response),
      revoke: async (granteeID: string) => void (await send(Api.routes.runAs.revoke, { params: { granteeID } })),
    },

    secret: {
      list: async () => read(await send(Api.routes.secret.list), Api.routes.secret.list.response),
      put: async (name: string, input: z.input<typeof Api.routes.secret.put.body>) =>
        read(await send(Api.routes.secret.put, { params: { name }, body: input }), Api.routes.secret.put.response),
      remove: async (name: string) => void (await send(Api.routes.secret.remove, { params: { name } })),
    },

    memory: {
      list: async (query: Memory.ListQuery = {}) =>
        read(await send(Api.routes.memory.list, { query: defined(query) }), Api.routes.memory.list.response),
      approve: async (memoryID: string, options: { expectedRevision?: number } = {}) =>
        read(
          await send(Api.routes.memory.approve, {
            params: { memoryID },
            query: defined({ expectedRevision: options.expectedRevision?.toString() }),
          }),
          Api.routes.memory.approve.response,
        ),
      discard: async (memoryID: string) => void (await send(Api.routes.memory.discard, { params: { memoryID } })),
      update: async (memoryID: string, input: z.input<typeof Api.routes.memory.update.body>) =>
        read(
          await send(Api.routes.memory.update, { params: { memoryID }, body: input }),
          Api.routes.memory.update.response,
        ),
      purge: async () => void (await send(Api.routes.memory.purge)),
      versions: async (memoryID: string) =>
        read(await send(Api.routes.memory.versions, { params: { memoryID } }), Api.routes.memory.versions.response),
      remove: async (memoryID: string, options: { purge?: boolean } = {}) =>
        void (await send(Api.routes.memory.remove, {
          params: { memoryID },
          query: options.purge ? { purge: "true" } : undefined,
        })),
      export: async () => read(await send(Api.routes.memory.export), Api.routes.memory.export.response),
      preferences: async () => read(await send(Api.routes.memory.preferences), Api.routes.memory.preferences.response),
      updatePreferences: async (input: z.input<typeof Api.routes.memory.updatePreferences.body>) =>
        read(
          await send(Api.routes.memory.updatePreferences, { body: input }),
          Api.routes.memory.updatePreferences.response,
        ),
    },

    agentMemory: {
      list: async (agentID: string) =>
        read(await send(Api.routes.agentMemory.list, { params: { agentID } }), Api.routes.agentMemory.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.agentMemory.create.body>) =>
        read(
          await send(Api.routes.agentMemory.create, { params: { agentID }, body: input }),
          Api.routes.agentMemory.create.response,
        ),
      update: async (agentID: string, memoryID: string, input: z.input<typeof Api.routes.agentMemory.update.body>) =>
        read(
          await send(Api.routes.agentMemory.update, { params: { agentID, memoryID }, body: input }),
          Api.routes.agentMemory.update.response,
        ),
      remove: async (agentID: string, memoryID: string) =>
        void (await send(Api.routes.agentMemory.remove, { params: { agentID, memoryID } })),
      stats: async (agentID: string) =>
        read(await send(Api.routes.agentMemory.stats, { params: { agentID } }), Api.routes.agentMemory.stats.response),
    },

    knowledge: {
      list: async () => read(await send(Api.routes.knowledge.list), Api.routes.knowledge.list.response),
      /** Fields left out take the base's defaults. */
      create: async (input: z.input<typeof Api.routes.knowledge.create.body>) =>
        read(await send(Api.routes.knowledge.create, { body: input }), Api.routes.knowledge.create.response),
      get: async (knowledgeBaseID: string) =>
        read(await send(Api.routes.knowledge.get, { params: { knowledgeBaseID } }), Api.routes.knowledge.get.response),
      update: async (knowledgeBaseID: string, input: z.input<typeof Api.routes.knowledge.update.body>) =>
        read(
          await send(Api.routes.knowledge.update, { params: { knowledgeBaseID }, body: input }),
          Api.routes.knowledge.update.response,
        ),
      remove: async (knowledgeBaseID: string) =>
        void (await send(Api.routes.knowledge.remove, { params: { knowledgeBaseID } })),
      documents: async (knowledgeBaseID: string) =>
        read(
          await send(Api.routes.knowledge.documents, { params: { knowledgeBaseID } }),
          Api.routes.knowledge.documents.response,
        ),
      /** Uploads a document; its name keeps the extension, which decides how its text is read. */
      upload: async (knowledgeBaseID: string, file: Blob, name: string) =>
        read(
          await send(Api.routes.knowledge.upload, { params: { knowledgeBaseID }, file, fileName: name }),
          Api.routes.knowledge.upload.response,
        ),
      /** Copies one ready run artifact the caller can read into a knowledge base as a document. */
      promote: async (knowledgeBaseID: string, input: z.input<typeof Api.routes.knowledge.promote.body>) =>
        read(
          await send(Api.routes.knowledge.promote, { params: { knowledgeBaseID }, body: input }),
          Api.routes.knowledge.promote.response,
        ),
      download: async (knowledgeBaseID: string, documentID: string) =>
        (await send(Api.routes.knowledge.download, { params: { knowledgeBaseID, documentID } })).blob(),
      documentText: async (knowledgeBaseID: string, documentID: string) =>
        read(
          await send(Api.routes.knowledge.documentText, { params: { knowledgeBaseID, documentID } }),
          Api.routes.knowledge.documentText.response,
        ),
      removeDocument: async (knowledgeBaseID: string, documentID: string) =>
        void (await send(Api.routes.knowledge.removeDocument, { params: { knowledgeBaseID, documentID } })),
      retryIndexing: async (knowledgeBaseID: string, documentID: string) =>
        read(
          await send(Api.routes.knowledge.retryIndexing, { params: { knowledgeBaseID, documentID } }),
          Api.routes.knowledge.retryIndexing.response,
        ),
      search: async (query: { q: string; knowledgeBaseID?: string; limit?: number; mode?: Knowledge.SearchMode }) =>
        read(
          await send(Api.routes.knowledge.search, { query: definedNumbers(query) }),
          Api.routes.knowledge.search.response,
        ),
      /** What a run of the signed-in user would retrieve from these bases; all readable ones when omitted. */
      preview: async (query: { q: string; knowledgeBaseIDs?: readonly string[]; limit?: number }) =>
        read(
          await send(Api.routes.knowledge.preview, {
            query: definedNumbers({
              q: query.q,
              knowledgeBaseIDs: query.knowledgeBaseIDs?.join(","),
              limit: query.limit,
            }),
          }),
          Api.routes.knowledge.preview.response,
        ),
      index: async (knowledgeBaseID: string) =>
        read(
          await send(Api.routes.knowledge.index, { params: { knowledgeBaseID } }),
          Api.routes.knowledge.index.response,
        ),
      /** Embeds chunks missing vectors for the configured embedding model; owner or admin only. */
      reindex: async (knowledgeBaseID: string) =>
        read(
          await send(Api.routes.knowledge.reindex, { params: { knowledgeBaseID } }),
          Api.routes.knowledge.reindex.response,
        ),
    },

    agent: {
      list: async () => read(await send(Api.routes.agent.list), Api.routes.agent.list.response),
      /** Fields left out take the spec's defaults. */
      create: async (input: z.input<typeof AgentSpec.Input>) =>
        read(await send(Api.routes.agent.create, { body: input }), Api.routes.agent.create.response),
      get: async (agentID: string) =>
        read(await send(Api.routes.agent.get, { params: { agentID } }), Api.routes.agent.get.response),
      update: async (agentID: string, input: z.input<typeof Api.routes.agent.update.body>) =>
        read(
          await send(Api.routes.agent.update, { params: { agentID }, body: input }),
          Api.routes.agent.update.response,
        ),
      /** A proposal to review; it saves nothing. */
      suggest: async (input: z.input<typeof Api.routes.agent.suggest.body>) =>
        read(await send(Api.routes.agent.suggest, { body: input }), Api.routes.agent.suggest.response),
      /** Creates the agent without publishing a version. */
      createDraft: async (input: z.input<typeof Api.routes.agent.createDraft.body>) =>
        read(await send(Api.routes.agent.createDraft, { body: input }), Api.routes.agent.createDraft.response),
      draft: async (agentID: string) =>
        read(await send(Api.routes.agent.draft, { params: { agentID } }), Api.routes.agent.draft.response),
      /** What a run of the saved draft would use. Read only: it starts nothing. */
      preview: async (agentID: string, query: z.input<typeof Api.routes.agent.preview.query> = {}) =>
        read(
          await send(Api.routes.agent.preview, {
            params: { agentID },
            query: { ...query },
          }),
          Api.routes.agent.preview.response,
        ),
      saveDraft: async (agentID: string, input: z.input<typeof Api.routes.agent.saveDraft.body>) =>
        read(
          await send(Api.routes.agent.saveDraft, { params: { agentID }, body: input }),
          Api.routes.agent.saveDraft.response,
        ),
      publish: async (agentID: string, input: z.input<typeof Api.routes.agent.publish.body> = {}) =>
        read(
          await send(Api.routes.agent.publish, { params: { agentID }, body: input }),
          Api.routes.agent.publish.response,
        ),
      promote: async (agentID: string, label: string, input: z.input<typeof Api.routes.agent.promote.body>) =>
        read(
          await send(Api.routes.agent.promote, { params: { agentID, label }, body: input }),
          Api.routes.agent.promote.response,
        ),
      maintainers: async (agentID: string, input: z.input<typeof Api.routes.agent.maintainers.body>) =>
        read(
          await send(Api.routes.agent.maintainers, { params: { agentID }, body: input }),
          Api.routes.agent.maintainers.response,
        ),
      changes: async (agentID: string, query: z.input<typeof Api.routes.agent.changes.query> = {}) =>
        read(
          await send(Api.routes.agent.changes, { params: { agentID }, query: defined(query) }),
          Api.routes.agent.changes.response,
        ),
      openChange: async (agentID: string, input: z.input<typeof Api.routes.agent.openChange.body>) =>
        read(
          await send(Api.routes.agent.openChange, { params: { agentID }, body: input }),
          Api.routes.agent.openChange.response,
        ),
      change: async (agentID: string, changeID: string) =>
        read(await send(Api.routes.agent.change, { params: { agentID, changeID } }), Api.routes.agent.change.response),
      updateChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.updateChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.updateChange.response,
        ),
      submitChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.submitChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.submitChange.response,
        ),
      approveChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.approveChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.approveChange.response,
        ),
      rejectChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.rejectChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.rejectChange.response,
        ),
      rebaseChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.rebaseChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.rebaseChange.response,
        ),
      remove: async (agentID: string) => void (await send(Api.routes.agent.remove, { params: { agentID } })),
      specs: async () => read(await send(Api.routes.agent.specs), Api.routes.agent.specs.response),
      scores: async (agentID: string) =>
        read(await send(Api.routes.agent.scores, { params: { agentID } }), Api.routes.agent.scores.response),
      scoreRuns: async (agentID: string, input: Score.RunsInput) =>
        read(
          await send(Api.routes.agent.scoreRuns, { params: { agentID }, body: input }),
          Api.routes.agent.scoreRuns.response,
        ),
      scoreLabels: async (agentID: string) =>
        read(await send(Api.routes.agent.scoreLabels, { params: { agentID } }), Api.routes.agent.scoreLabels.response),
      releasePolicy: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releasePolicy, { params: { agentID } }),
          Api.routes.agent.releasePolicy.response,
        ),
      setReleasePolicy: async (agentID: string, input: z.input<typeof Api.routes.agent.setReleasePolicy.body>) =>
        read(
          await send(Api.routes.agent.setReleasePolicy, { params: { agentID }, body: input }),
          Api.routes.agent.setReleasePolicy.response,
        ),
      removeReleasePolicy: async (agentID: string) =>
        void (await send(Api.routes.agent.removeReleasePolicy, { params: { agentID } })),
      compareReleases: async (agentID: string, input: z.input<typeof Api.routes.agent.compareReleases.body>) =>
        read(
          await send(Api.routes.agent.compareReleases, { params: { agentID }, body: input }),
          Api.routes.agent.compareReleases.response,
        ),
      releaseReports: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releaseReports, { params: { agentID } }),
          Api.routes.agent.releaseReports.response,
        ),
      releaseHistory: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releaseHistory, { params: { agentID } }),
          Api.routes.agent.releaseHistory.response,
        ),
      evaluations: async (agentID: string) =>
        read(await send(Api.routes.agent.evaluations, { params: { agentID } }), Api.routes.agent.evaluations.response),
      versions: async (agentID: string) =>
        read(await send(Api.routes.agent.versions, { params: { agentID } }), Api.routes.agent.versions.response),
      version: async (agentID: string, version: number) =>
        read(
          await send(Api.routes.agent.version, { params: { agentID, version: String(version) } }),
          Api.routes.agent.version.response,
        ),
      diff: async (agentID: string, from: number, to: number) =>
        read(
          await send(Api.routes.agent.diff, { params: { agentID, from: String(from), to: String(to) } }),
          Api.routes.agent.diff.response,
        ),
      /** Exports the draft, or one published version, as its encoded YAML manifest file. */
      export: async (agentID: string, query: z.output<typeof Api.routes.agent.export.query> = {}) =>
        exported(await send(Api.routes.agent.export, { params: { agentID }, query: definedNumbers(query) })),
      /** Imports a manifest as a draft; `created` is true when it created a new agent, false when it updated one. */
      import: async (input: z.input<typeof Api.routes.agent.import.body>) => {
        const response = await send(Api.routes.agent.import, { body: input })
        return {
          spec: await read(response, Api.routes.agent.import.response),
          created: response.status === 201,
        }
      },
    },

    agentTest: {
      generate: async (agentID: string, input: z.input<typeof Api.routes.agentTest.generate.body>) =>
        read(
          await send(Api.routes.agentTest.generate, { params: { agentID }, body: input }),
          Api.routes.agentTest.generate.response,
        ),
      list: async (agentID: string) =>
        read(await send(Api.routes.agentTest.list, { params: { agentID } }), Api.routes.agentTest.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.agentTest.create.body>) =>
        read(
          await send(Api.routes.agentTest.create, { params: { agentID }, body: input }),
          Api.routes.agentTest.create.response,
        ),
      get: async (agentID: string, testID: string) =>
        read(await send(Api.routes.agentTest.get, { params: { agentID, testID } }), Api.routes.agentTest.get.response),
      update: async (agentID: string, testID: string, input: z.input<typeof Api.routes.agentTest.update.body>) =>
        read(
          await send(Api.routes.agentTest.update, { params: { agentID, testID }, body: input }),
          Api.routes.agentTest.update.response,
        ),
      remove: async (agentID: string, testID: string) =>
        void (await send(Api.routes.agentTest.remove, { params: { agentID, testID } })),
      run: async (agentID: string, input: z.input<typeof Api.routes.agentTest.run.body>) =>
        read(
          await send(Api.routes.agentTest.run, { params: { agentID }, body: input }),
          Api.routes.agentTest.run.response,
        ),
      runs: async (agentID: string, testID: string) =>
        read(
          await send(Api.routes.agentTest.runs, { params: { agentID, testID } }),
          Api.routes.agentTest.runs.response,
        ),
      getRun: async (agentID: string, runID: string) =>
        read(
          await send(Api.routes.agentTest.getRun, { params: { agentID, runID } }),
          Api.routes.agentTest.getRun.response,
        ),
    },

    trigger: {
      list: async (agentID: string) =>
        read(await send(Api.routes.trigger.list, { params: { agentID } }), Api.routes.trigger.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.trigger.create.body>) =>
        read(
          await send(Api.routes.trigger.create, { params: { agentID }, body: input }),
          Api.routes.trigger.create.response,
        ),
      update: async (agentID: string, triggerID: string, input: z.input<typeof Api.routes.trigger.update.body>) =>
        read(
          await send(Api.routes.trigger.update, { params: { agentID, triggerID }, body: input }),
          Api.routes.trigger.update.response,
        ),
      remove: async (agentID: string, triggerID: string) =>
        void (await send(Api.routes.trigger.remove, { params: { agentID, triggerID } })),
      rotate: async (agentID: string, triggerID: string) =>
        read(
          await send(Api.routes.trigger.rotate, { params: { agentID, triggerID } }),
          Api.routes.trigger.rotate.response,
        ),
    },

    agentKey: {
      list: async (agentID: string) =>
        read(await send(Api.routes.agentKey.list, { params: { agentID } }), Api.routes.agentKey.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.agentKey.create.body>) =>
        read(
          await send(Api.routes.agentKey.create, { params: { agentID }, body: input }),
          Api.routes.agentKey.create.response,
        ),
      revoke: async (agentID: string, keyID: string) =>
        read(
          await send(Api.routes.agentKey.revoke, { params: { agentID, keyID } }),
          Api.routes.agentKey.revoke.response,
        ),
    },

    integration: {
      list: async (agentID: string) =>
        read(await send(Api.routes.integration.list, { params: { agentID } }), Api.routes.integration.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.integration.create.body>) =>
        read(
          await send(Api.routes.integration.create, { params: { agentID }, body: input }),
          Api.routes.integration.create.response,
        ),
      revoke: async (agentID: string, bindingID: string) =>
        read(
          await send(Api.routes.integration.revoke, { params: { agentID, bindingID } }),
          Api.routes.integration.revoke.response,
        ),
      /** With a bound agent key: starts a run, or answers with the run this request ID already started. */
      start: async (requestID: string, input: z.input<typeof Api.routes.run.create.body>) =>
        read(
          await send(Api.routes.run.create, { body: input, headers: { [Integration.REQUEST_ID_HEADER]: requestID } }),
          Api.routes.run.create.response,
        ),
      status: async (requestID: string) =>
        read(
          await send(Api.routes.integration.status, { params: { requestID } }),
          Api.routes.integration.status.response,
        ),
    },

    channel: {
      list: async () => read(await send(Api.routes.channel.list), Api.routes.channel.list.response),
      create: async (input: Channel.BindingInput) =>
        read(await send(Api.routes.channel.create, { body: input }), Api.routes.channel.create.response),
      disable: async (channelID: string) =>
        read(await send(Api.routes.channel.disable, { params: { channelID } }), Api.routes.channel.disable.response),
      enable: async (channelID: string) =>
        read(await send(Api.routes.channel.enable, { params: { channelID } }), Api.routes.channel.enable.response),
      senders: async (channelID: string) =>
        read(await send(Api.routes.channel.senders, { params: { channelID } }), Api.routes.channel.senders.response),
      addSender: async (channelID: string, input: Channel.SenderInput) =>
        read(
          await send(Api.routes.channel.addSender, { params: { channelID }, body: input }),
          Api.routes.channel.addSender.response,
        ),
      removeSender: async (channelID: string, senderID: string) => {
        await send(Api.routes.channel.removeSender, { params: { channelID, senderID } })
      },
    },

    provider: {
      list: async () => read(await send(Api.routes.provider.list), Api.routes.provider.list.response),
      create: async (input: z.input<typeof Api.routes.provider.create.body>) =>
        read(await send(Api.routes.provider.create, { body: input }), Api.routes.provider.create.response),
      get: async (providerID: string) =>
        read(await send(Api.routes.provider.get, { params: { providerID } }), Api.routes.provider.get.response),
      update: async (providerID: string, input: z.input<typeof Api.routes.provider.update.body>) =>
        read(
          await send(Api.routes.provider.update, { params: { providerID }, body: input }),
          Api.routes.provider.update.response,
        ),
      remove: async (providerID: string) => void (await send(Api.routes.provider.remove, { params: { providerID } })),
    },

    catalog: {
      tools: async (query: Catalog.Query = {}) =>
        read(await send(Api.routes.catalog.tools, { query: defined(query) }), Api.routes.catalog.tools.response),
      categories: async () => read(await send(Api.routes.catalog.categories), Api.routes.catalog.categories.response),
    },

    marketplace: {
      list: async () => read(await send(Api.routes.marketplace.list), Api.routes.marketplace.list.response),
      get: async (entryID: string) =>
        read(await send(Api.routes.marketplace.get, { params: { entryID } }), Api.routes.marketplace.get.response),
      add: async (entryID: string) =>
        read(await send(Api.routes.marketplace.add, { params: { entryID } }), Api.routes.marketplace.add.response),
      custom: async (input: z.input<typeof Api.routes.marketplace.custom.body>) =>
        read(await send(Api.routes.marketplace.custom, { body: input }), Api.routes.marketplace.custom.response),
    },

    toolbox: {
      list: async () => read(await send(Api.routes.toolbox.list), Api.routes.toolbox.list.response),
      create: async (input: z.input<typeof Api.routes.toolbox.create.body>) =>
        read(await send(Api.routes.toolbox.create, { body: input }), Api.routes.toolbox.create.response),
      get: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.get, { params: { toolboxID } }), Api.routes.toolbox.get.response),
      update: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.update.body>) =>
        read(
          await send(Api.routes.toolbox.update, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.update.response,
        ),
      remove: async (toolboxID: string) => void (await send(Api.routes.toolbox.remove, { params: { toolboxID } })),
      validate: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.validate, { params: { toolboxID } }), Api.routes.toolbox.validate.response),
      test: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.test.body>) =>
        read(
          await send(Api.routes.toolbox.test, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.test.response,
        ),
      testSource: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.testSource.body> = {}) =>
        read(
          await send(Api.routes.toolbox.testSource, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.testSource.response,
        ),
      sync: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.syncMcp.body> = {}) =>
        read(
          await send(Api.routes.toolbox.syncMcp, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.syncMcp.response,
        ),
      syncSource: async (toolboxID: string, sourceID: string, input: z.input<typeof Api.routes.toolbox.sync.body>) =>
        read(
          await send(Api.routes.toolbox.sync, { params: { toolboxID, sourceID }, body: input }),
          Api.routes.toolbox.sync.response,
        ),
      publish: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.publish.body> = {}) =>
        read(
          await send(Api.routes.toolbox.publish, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.publish.response,
        ),
      versions: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.versions, { params: { toolboxID } }), Api.routes.toolbox.versions.response),
      version: async (toolboxID: string, version: number) =>
        read(
          await send(Api.routes.toolbox.version, { params: { toolboxID, version: String(version) } }),
          Api.routes.toolbox.version.response,
        ),
      rollback: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.rollback.body>) =>
        read(
          await send(Api.routes.toolbox.rollback, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.rollback.response,
        ),
      import: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.import.body>) =>
        read(
          await send(Api.routes.toolbox.import, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.import.response,
        ),
      submit: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.submit.body>) =>
        read(
          await send(Api.routes.toolbox.submit, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.submit.response,
        ),
      reviews: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.reviews, { params: { toolboxID } }), Api.routes.toolbox.reviews.response),
      approve: async (toolboxID: string, reviewID: string, input: z.input<typeof Api.routes.toolbox.approve.body>) =>
        read(
          await send(Api.routes.toolbox.approve, { params: { toolboxID, reviewID }, body: input }),
          Api.routes.toolbox.approve.response,
        ),
      reject: async (toolboxID: string, reviewID: string, input: z.input<typeof Api.routes.toolbox.reject.body>) =>
        read(
          await send(Api.routes.toolbox.reject, { params: { toolboxID, reviewID }, body: input }),
          Api.routes.toolbox.reject.response,
        ),
      changes: async (toolboxID: string, query: ToolboxReview.ChangeListQuery = {}) =>
        read(
          await send(Api.routes.toolbox.changes, { params: { toolboxID }, query: defined(query) }),
          Api.routes.toolbox.changes.response,
        ),
      openChange: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.openChange.body>) =>
        read(
          await send(Api.routes.toolbox.openChange, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.openChange.response,
        ),
      change: async (toolboxID: string, changeID: string) =>
        read(
          await send(Api.routes.toolbox.change, { params: { toolboxID, changeID } }),
          Api.routes.toolbox.change.response,
        ),
      updateChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.updateChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.updateChange.response,
        ),
      runChecks: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.runChecks.body> = {},
      ) =>
        read(
          await send(Api.routes.toolbox.runChecks, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.runChecks.response,
        ),
      submitChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.submitChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.submitChange.response,
        ),
      approveChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.approveChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.approveChange.response,
        ),
      rejectChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.rejectChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.rejectChange.response,
        ),
      rebaseChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.rebaseChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.rebaseChange.response,
        ),
      maintainers: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.maintainers.body>) =>
        read(
          await send(Api.routes.toolbox.maintainers, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.maintainers.response,
        ),
      fork: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.fork.body>) =>
        read(
          await send(Api.routes.toolbox.fork, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.fork.response,
        ),
    },

    review: {
      queue: async (query: ToolboxReview.ListQuery = {}) =>
        read(await send(Api.routes.review.queue, { query: defined(query) }), Api.routes.review.queue.response),
    },

    audit: {
      toolboxCalls: async (query: Audit.Query = {}) =>
        read(
          await send(Api.routes.audit.toolboxCalls, { query: definedNumbers(query) }),
          Api.routes.audit.toolboxCalls.response,
        ),
      auth: async (query: Audit.AuthQuery = {}) =>
        read(await send(Api.routes.audit.auth, { query: definedNumbers(query) }), Api.routes.audit.auth.response),
      config: async (query: Audit.ConfigQuery = {}) =>
        read(await send(Api.routes.audit.config, { query: definedNumbers(query) }), Api.routes.audit.config.response),
    },

    registry: {
      list: async (query: Registry.ListQuery = {}) =>
        read(await send(Api.routes.registry.list, { query: defined(query) }), Api.routes.registry.list.response),
      /** Fields left out take the item's defaults. */
      items: async () => read(await send(Api.routes.registry.items), Api.routes.registry.items.response),
      create: async (input: z.input<typeof Registry.Input>) =>
        read(await send(Api.routes.registry.create, { body: input }), Api.routes.registry.create.response),
      get: async (itemID: string) =>
        read(await send(Api.routes.registry.get, { params: { itemID } }), Api.routes.registry.get.response),
      update: async (itemID: string, input: z.input<typeof Api.routes.registry.update.body>) =>
        read(
          await send(Api.routes.registry.update, { params: { itemID }, body: input }),
          Api.routes.registry.update.response,
        ),
      publish: async (itemID: string, input: z.input<typeof Api.routes.registry.publish.body> = {}) =>
        read(
          await send(Api.routes.registry.publish, { params: { itemID }, body: input }),
          Api.routes.registry.publish.response,
        ),
      deprecate: async (
        itemID: string,
        version: number,
        input: z.input<typeof Api.routes.registry.deprecate.body> = {},
      ) =>
        read(
          await send(Api.routes.registry.deprecate, { params: { itemID, version: String(version) }, body: input }),
          Api.routes.registry.deprecate.response,
        ),
      checks: async (itemID: string) =>
        read(await send(Api.routes.registry.checks, { params: { itemID } }), Api.routes.registry.checks.response),
      promote: async (itemID: string, label: string, input: z.input<typeof Api.routes.registry.promote.body>) =>
        read(
          await send(Api.routes.registry.promote, { params: { itemID, label }, body: input }),
          Api.routes.registry.promote.response,
        ),
      getLabelGate: async (itemID: string, label: string) =>
        read(
          await send(Api.routes.registry.getLabelGate, { params: { itemID, label } }),
          Api.routes.registry.getLabelGate.response,
        ),
      labelGate: async (itemID: string, label: string, input: z.input<typeof Api.routes.registry.labelGate.body>) =>
        read(
          await send(Api.routes.registry.labelGate, { params: { itemID, label }, body: input }),
          Api.routes.registry.labelGate.response,
        ),
      maintainers: async (itemID: string, input: z.input<typeof Api.routes.registry.maintainers.body>) =>
        read(
          await send(Api.routes.registry.maintainers, { params: { itemID }, body: input }),
          Api.routes.registry.maintainers.response,
        ),
      changes: async (itemID: string, query: z.input<typeof Api.routes.registry.changes.query> = {}) =>
        read(
          await send(Api.routes.registry.changes, { params: { itemID }, query: defined(query) }),
          Api.routes.registry.changes.response,
        ),
      openChange: async (itemID: string, input: z.input<typeof Api.routes.registry.openChange.body>) =>
        read(
          await send(Api.routes.registry.openChange, { params: { itemID }, body: input }),
          Api.routes.registry.openChange.response,
        ),
      change: async (itemID: string, changeID: string) =>
        read(
          await send(Api.routes.registry.change, { params: { itemID, changeID } }),
          Api.routes.registry.change.response,
        ),
      updateChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.updateChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.updateChange.response,
        ),
      submitChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.submitChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.submitChange.response,
        ),
      approveChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.approveChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.approveChange.response,
        ),
      rejectChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.rejectChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.rejectChange.response,
        ),
      rebaseChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.rebaseChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.rebaseChange.response,
        ),
      remove: async (itemID: string) => void (await send(Api.routes.registry.remove, { params: { itemID } })),
      versions: async (itemID: string) =>
        read(await send(Api.routes.registry.versions, { params: { itemID } }), Api.routes.registry.versions.response),
      version: async (itemID: string, version: number) =>
        read(
          await send(Api.routes.registry.version, { params: { itemID, version: String(version) } }),
          Api.routes.registry.version.response,
        ),
      diff: async (itemID: string, from: number, to: number) =>
        read(
          await send(Api.routes.registry.diff, { params: { itemID, from: String(from), to: String(to) } }),
          Api.routes.registry.diff.response,
        ),
      usage: async (itemID: string) =>
        read(await send(Api.routes.registry.usage, { params: { itemID } }), Api.routes.registry.usage.response),
      testGuardrail: async (itemID: string, input: z.input<typeof Api.routes.registry.testGuardrail.body>) =>
        read(
          await send(Api.routes.registry.testGuardrail, { params: { itemID }, body: input }),
          Api.routes.registry.testGuardrail.response,
        ),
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
      /** Exports the draft, or one published version, as its encoded manifest file (Markdown, YAML or skill zip). */
      export: async (itemID: string, query: z.output<typeof Api.routes.registry.export.query> = {}) =>
        exported(await send(Api.routes.registry.export, { params: { itemID }, query: definedNumbers(query) })),
      /** Imports a manifest as a draft; `created` is true when it created a new item, false when it updated one. */
      import: async (input: z.input<typeof Api.routes.registry.import.body>) => {
        const response = await send(Api.routes.registry.import, { body: input })
        return {
          item: await read(response, Api.routes.registry.import.response),
          created: response.status === 201,
        }
      },
    },

    usage: {
      get: async (query: Partial<Usage.Query> = {}) =>
        read(await send(Api.routes.usage.get, { query: defined(query) }), Api.routes.usage.get.response),
    },

    settings: {
      get: async () => read(await send(Api.routes.settings.get), Api.routes.settings.get.response),
      update: async (input: z.input<typeof Api.routes.settings.update.body>) =>
        read(await send(Api.routes.settings.update, { body: input }), Api.routes.settings.update.response),
      ceiling: async () => read(await send(Api.routes.settings.ceiling), Api.routes.settings.ceiling.response),
      setCeiling: async (input: z.input<typeof Api.routes.settings.setCeiling.body>) =>
        read(await send(Api.routes.settings.setCeiling, { body: input }), Api.routes.settings.setCeiling.response),
      preferences: async () =>
        read(await send(Api.routes.settings.preferences), Api.routes.settings.preferences.response),
      updatePreferences: async (input: z.input<typeof Api.routes.settings.updatePreferences.body>) =>
        read(
          await send(Api.routes.settings.updatePreferences, { body: input }),
          Api.routes.settings.updatePreferences.response,
        ),
    },

    artifact: {
      list: async (query: Artifact.ListQuery = {}) =>
        read(await send(Api.routes.artifact.list, { query: definedNumbers(query) }), Api.routes.artifact.list.response),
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
        read(await send(Api.routes.run.list, { query: definedNumbers(query) }), Api.routes.run.list.response),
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
      /** Starts a run on the server and returns at once. Follow it with `events`. */
      create: async (input: Run.CreateInput) =>
        read(await send(Api.routes.run.create, { body: input }), Api.routes.run.create.response),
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
    },

    evaluationConsent: {
      get: async () => read(await send(Api.routes.evaluationConsent.get), Api.routes.evaluationConsent.get.response),
      put: async (input: z.input<typeof Api.routes.evaluationConsent.put.body>) =>
        read(await send(Api.routes.evaluationConsent.put, { body: input }), Api.routes.evaluationConsent.put.response),
    },
    search: {
      query: async (query: Search.Query = {}) =>
        read(await send(Api.routes.search.query, { query: definedNumbers(query) }), Api.routes.search.query.response),
    },

    session: {
      list: async (query: Session.ListQuery = {}) =>
        read(await send(Api.routes.session.list, { query: definedNumbers(query) }), Api.routes.session.list.response),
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
export type Client = ReturnType<typeof create>

async function exported(response: Response): Promise<ExportedFile> {
  const disposition = response.headers.get("content-disposition")
  const fallback = disposition?.match(/filename="?([^";]+)"?/)?.[1]?.trim()
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  return {
    content: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "",
    filename: encoded ? (decodeFilename(encoded) ?? fallback) : fallback,
  }
}

function decodeFilename(encoded: string) {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return undefined
  }
}

/** Query values without the unset ones, so `undefined` never reaches the URL. */
function defined(query: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined))
}

function definedNumbers(query: Record<string, string | number | undefined>) {
  return Object.fromEntries(
    Object.entries(query).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])),
  )
}
