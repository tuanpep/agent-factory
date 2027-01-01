export * as PlatformClient from "./platform"

import type { z } from "zod"

import { Api } from "../api"
import type { Audit } from "../audit"
import type { AuditStream } from "../audit-stream"
import type { RunFact } from "../run-fact"
import type { Search } from "../search"
import type { Usage } from "../usage"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    health: async () => read(await send(Api.routes.health.get), Api.routes.health.get.response),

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

    audit: {
      toolboxCalls: async (query: Audit.Query = {}) =>
        read(
          await send(Api.routes.audit.toolboxCalls, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.audit.toolboxCalls.response,
        ),
      auth: async (query: Audit.AuthQuery = {}) =>
        read(
          await send(Api.routes.audit.auth, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.audit.auth.response,
        ),
      config: async (query: Audit.ConfigQuery = {}) =>
        read(
          await send(Api.routes.audit.config, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.audit.config.response,
        ),
      stream: async (query: AuditStream.Query = {}) =>
        read(
          await send(Api.routes.audit.stream, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.audit.stream.response,
        ),
      runs: async (query: RunFact.Query = {}) =>
        read(
          await send(Api.routes.audit.runs, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.audit.runs.response,
        ),
    },

    usage: {
      get: async (query: Partial<Usage.Query> = {}) =>
        read(
          await send(Api.routes.usage.get, { query: ClientTransport.defined(query) }),
          Api.routes.usage.get.response,
        ),
    },

    spend: {
      get: async () => read(await send(Api.routes.spend.get), Api.routes.spend.get.response),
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

    evaluationConsent: {
      get: async () => read(await send(Api.routes.evaluationConsent.get), Api.routes.evaluationConsent.get.response),
      put: async (input: z.input<typeof Api.routes.evaluationConsent.put.body>) =>
        read(await send(Api.routes.evaluationConsent.put, { body: input }), Api.routes.evaluationConsent.put.response),
    },

    search: {
      query: async (query: Search.Query = {}) =>
        read(
          await send(Api.routes.search.query, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.search.query.response,
        ),
    },
  }
}
