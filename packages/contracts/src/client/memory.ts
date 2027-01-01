export * as MemoryClient from "./memory"

import type { z } from "zod"

import { Api } from "../api"
import type { Knowledge } from "../knowledge"
import type { Memory } from "../memory"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    memory: {
      list: async (query: Memory.ListQuery = {}) =>
        read(
          await send(Api.routes.memory.list, { query: ClientTransport.defined(query) }),
          Api.routes.memory.list.response,
        ),
      approve: async (memoryID: string, options: { expectedRevision?: number } = {}) =>
        read(
          await send(Api.routes.memory.approve, {
            params: { memoryID },
            query: ClientTransport.defined({ expectedRevision: options.expectedRevision?.toString() }),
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
          await send(Api.routes.knowledge.search, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.knowledge.search.response,
        ),
      /** What a run of the signed-in user would retrieve from these bases; all readable ones when omitted. */
      preview: async (query: { q: string; knowledgeBaseIDs?: readonly string[]; limit?: number }) =>
        read(
          await send(Api.routes.knowledge.preview, {
            query: ClientTransport.definedNumbers({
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
  }
}
