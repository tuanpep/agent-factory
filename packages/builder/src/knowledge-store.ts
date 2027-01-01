export * as KnowledgeStore from "./knowledge-store"

import type { Knowledge } from "@xone/contracts/knowledge"

import { KnowledgeIndex } from "./knowledge-index"

/** One embedding model's vectors for a document's chunks, in chunk order. */
export interface ChunkEmbedding {
  /** Model identifier; vectors from different models are never compared. */
  model: string
  vectors: readonly (readonly number[])[]
}

export type Indexing = { state: "running" } | { state: "failed"; error: string }

/** A chunk to store: bare text, or a passage with its place in the document. */
export type Chunk = string | KnowledgeIndex.Passage

/** A chunk as the passage it is stored as. */
export const passage = (chunk: Chunk): KnowledgeIndex.Passage => (typeof chunk === "string" ? { text: chunk } : chunk)

export interface SearchInput {
  baseIDs: readonly string[]
  query: string
  limit: number
  /** Query vector for hybrid search; absent means keyword search only. */
  queryVector?: readonly number[]
  /** Model that produced `queryVector`; only chunks embedded by this model contribute similarity. */
  embeddingModel?: string
}

/** Where knowledge bases, their documents and their searchable text chunks live. */
export interface Store {
  /** Oldest-first by name, ignoring case. */
  listBases(): Promise<Knowledge.Info[]>
  getBase(id: string): Promise<Knowledge.Info | undefined>
  createBase(base: Knowledge.Info): Promise<Knowledge.Info>
  updateBase(base: Knowledge.Info): Promise<Knowledge.Info>
  /** Removes the base with its documents and chunks; false when no base has that ID. */
  removeBase(id: string): Promise<boolean>
  listDocuments(knowledgeBaseID: string): Promise<Knowledge.Document[]>
  getDocument(id: string): Promise<Knowledge.Document | undefined>
  /** Stores the metadata, indexed chunks and optional one-per-chunk embeddings together. */
  addDocument(
    document: Knowledge.Document,
    chunks: readonly Chunk[],
    embedding?: ChunkEmbedding,
  ): Promise<Knowledge.Document>
  /**
   * Swaps a stored document's chunks, vectors and index version for new ones in one write; false when the document is
   * missing. `document.chunks` is the number of new chunks and `document.chars` the length of their text.
   */
  replaceChunks(document: Knowledge.Document, chunks: readonly Chunk[], embedding?: ChunkEmbedding): Promise<boolean>
  /**
   * Replaces or clears every stored chunk embedding of one document; false when the document is missing. Stored vectors
   * also end its `indexing` state.
   */
  setEmbedding(documentID: string, embedding: ChunkEmbedding | undefined): Promise<boolean>
  /** Records that a document is being indexed or that it failed, or clears that; false when the document is missing. */
  setIndexing(documentID: string, indexing: Indexing | undefined): Promise<boolean>
  /** Every document whose indexing has not finished, oldest first: what a restarted process takes up again. */
  runningDocuments(): Promise<Knowledge.Document[]>
  /** Documents with at least one chunk not embedded by `model`, optionally limited to one base. */
  pendingEmbeddings(model: string, knowledgeBaseID?: string): Promise<Knowledge.Document[]>
  /** Removes one document from this base with its chunks; false when it is not there. */
  removeDocument(knowledgeBaseID: string, documentID: string): Promise<boolean>
  /** The ordered text chunks of one document. */
  documentChunks(documentID: string): Promise<string[]>
  /** The same chunks with where they sit: heading, page and added context. */
  documentPassages(documentID: string): Promise<KnowledgeIndex.Passage[]>
  /** Hybrid or keyword search over the listed bases. Every adapter ranks as `KnowledgeIndex.rank` does. */
  search(input: SearchInput): Promise<Knowledge.Hit[]>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const bases = new Map<string, Omit<Knowledge.Info, "documentCount">>()
  const documents = new Map<string, Knowledge.Document>()
  const chunks = new Map<string, KnowledgeIndex.Passage[]>()
  const embeddings = new Map<string, ChunkEmbedding>()
  const cloneBase = (base: Omit<Knowledge.Info, "documentCount">): Knowledge.Info => ({
    ...base,
    documentCount: [...documents.values()].filter((document) => document.knowledgeBaseID === base.id).length,
  })
  const cloneDocument = (document: Knowledge.Document): Knowledge.Document => structuredClone(document)
  const validateEmbedding = (chunkCount: number, embedding: ChunkEmbedding) => {
    if (embedding.vectors.length !== chunkCount)
      throw new Error(`Expected ${chunkCount} embedding vectors, received ${embedding.vectors.length}`)
    return {
      model: embedding.model,
      vectors: embedding.vectors.map((vector) => [...vector]),
    }
  }
  return {
    listBases: async () =>
      [...bases.values()]
        .map(cloneBase)
        .toSorted(
          (left, right) =>
            left.name.toLowerCase().localeCompare(right.name.toLowerCase()) || left.id.localeCompare(right.id),
        ),
    getBase: async (id) => {
      const found = bases.get(id)
      return found ? cloneBase(found) : undefined
    },
    async createBase(base) {
      const { documentCount: _, ...stored } = structuredClone(base)
      bases.set(stored.id, stored)
      return cloneBase(stored)
    },
    async updateBase(base) {
      const { documentCount: _, ...stored } = structuredClone(base)
      bases.set(stored.id, stored)
      return cloneBase(stored)
    },
    removeBase: async (id) => {
      if (!bases.has(id)) return false
      bases.delete(id)
      for (const [documentID, document] of documents) {
        if (document.knowledgeBaseID !== id) continue
        documents.delete(documentID)
        chunks.delete(documentID)
        embeddings.delete(documentID)
      }
      return true
    },
    listDocuments: async (knowledgeBaseID) =>
      [...documents.values()]
        .filter((document) => document.knowledgeBaseID === knowledgeBaseID)
        .toSorted((left, right) => left.uploadedAt.localeCompare(right.uploadedAt) || left.id.localeCompare(right.id))
        .map(cloneDocument),
    getDocument: async (id) => {
      const found = documents.get(id)
      return found ? cloneDocument(found) : undefined
    },
    async addDocument(document, textChunks, embedding) {
      const stored = cloneDocument(document)
      const validated = embedding ? validateEmbedding(textChunks.length, embedding) : undefined
      documents.set(stored.id, stored)
      chunks.set(
        stored.id,
        textChunks.map((chunk) => ({ ...passage(chunk) })),
      )
      if (validated) embeddings.set(stored.id, validated)
      else embeddings.delete(stored.id)
      return cloneDocument(stored)
    },
    async replaceChunks(document, textChunks, embedding) {
      if (!documents.has(document.id)) return false
      const validated = embedding ? validateEmbedding(textChunks.length, embedding) : undefined
      documents.set(document.id, cloneDocument(document))
      chunks.set(
        document.id,
        textChunks.map((chunk) => ({ ...passage(chunk) })),
      )
      if (validated) embeddings.set(document.id, validated)
      else embeddings.delete(document.id)
      return true
    },
    async setEmbedding(documentID, embedding) {
      const found = documents.get(documentID)
      if (!found) return false
      if (!embedding) {
        embeddings.delete(documentID)
        return true
      }
      embeddings.set(documentID, validateEmbedding(found.chunks, embedding))
      const { indexing: _, indexingError: __, ...done } = found
      documents.set(documentID, done)
      return true
    },
    async setIndexing(documentID, indexing) {
      const found = documents.get(documentID)
      if (!found) return false
      const { indexing: _, indexingError: __, ...rest } = found
      documents.set(documentID, {
        ...rest,
        ...(indexing ? { indexing: indexing.state } : {}),
        ...(indexing?.state === "failed" ? { indexingError: indexing.error } : {}),
      })
      return true
    },
    runningDocuments: async () =>
      [...documents.values()]
        .filter((document) => document.indexing === "running")
        .toSorted((left, right) => left.uploadedAt.localeCompare(right.uploadedAt) || left.id.localeCompare(right.id))
        .map(cloneDocument),
    async pendingEmbeddings(model, knowledgeBaseID) {
      return [...documents.values()]
        .filter(
          (document) =>
            (knowledgeBaseID === undefined || document.knowledgeBaseID === knowledgeBaseID) &&
            embeddings.get(document.id)?.model !== model,
        )
        .toSorted((left, right) => left.uploadedAt.localeCompare(right.uploadedAt) || left.id.localeCompare(right.id))
        .map(cloneDocument)
    },
    async removeDocument(knowledgeBaseID, documentID) {
      const found = documents.get(documentID)
      if (!found || found.knowledgeBaseID !== knowledgeBaseID) return false
      documents.delete(documentID)
      chunks.delete(documentID)
      embeddings.delete(documentID)
      return true
    },
    documentChunks: async (documentID) => (chunks.get(documentID) ?? []).map((chunk) => chunk.text),
    documentPassages: async (documentID) => structuredClone(chunks.get(documentID) ?? []),
    async search({ baseIDs, query, limit, queryVector, embeddingModel }) {
      if (!baseIDs.length) return []
      const allowed = new Set(baseIDs)
      const candidates: KnowledgeIndex.Candidate[] = []
      for (const document of documents.values()) {
        if (!allowed.has(document.knowledgeBaseID)) continue
        const base = bases.get(document.knowledgeBaseID)
        if (!base) continue
        const textChunks = chunks.get(document.id) ?? []
        const stored = embeddings.get(document.id)
        const vectors = stored && embeddingModel !== undefined && stored.model === embeddingModel ? stored.vectors : []
        textChunks.forEach((chunk, chunkIndex) => {
          const embedding = vectors[chunkIndex]
          candidates.push({
            knowledgeBaseID: document.knowledgeBaseID,
            knowledgeBaseName: base.name,
            documentID: document.id,
            documentName: document.name,
            chunkIndex,
            ...chunk,
            ...(document.revision === undefined ? {} : { revision: document.revision }),
            ...(embedding ? { embedding } : {}),
          })
        })
      }
      return KnowledgeIndex.rank(candidates, query, limit, queryVector ? { vector: queryVector } : undefined)
    },
    close: async () => {},
  }
}
