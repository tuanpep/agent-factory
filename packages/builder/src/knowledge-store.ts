export * as KnowledgeStore from "./knowledge-store"

import type { Knowledge } from "@xone/contracts/knowledge"

import { KnowledgeIndex } from "./knowledge-index"

export interface SearchInput {
  baseIDs: readonly string[]
  query: string
  limit: number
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
  /** Stores the metadata and indexed chunks together. */
  addDocument(document: Knowledge.Document, chunks: readonly string[]): Promise<Knowledge.Document>
  /** Removes one document from this base with its chunks; false when it is not there. */
  removeDocument(knowledgeBaseID: string, documentID: string): Promise<boolean>
  /** The ordered text chunks of one document. */
  documentChunks(documentID: string): Promise<string[]>
  /** Keyword search over the listed bases, ranked by `KnowledgeIndex.rank`. */
  search(input: SearchInput): Promise<Knowledge.Hit[]>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const bases = new Map<string, Omit<Knowledge.Info, "documentCount">>()
  const documents = new Map<string, Knowledge.Document>()
  const chunks = new Map<string, string[]>()
  const cloneBase = (base: Omit<Knowledge.Info, "documentCount">): Knowledge.Info => ({
    ...base,
    documentCount: [...documents.values()].filter((document) => document.knowledgeBaseID === base.id).length,
  })
  const cloneDocument = (document: Knowledge.Document): Knowledge.Document => structuredClone(document)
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
    async addDocument(document, textChunks) {
      const stored = cloneDocument(document)
      documents.set(stored.id, stored)
      chunks.set(stored.id, [...textChunks])
      return cloneDocument(stored)
    },
    async removeDocument(knowledgeBaseID, documentID) {
      const found = documents.get(documentID)
      if (!found || found.knowledgeBaseID !== knowledgeBaseID) return false
      documents.delete(documentID)
      chunks.delete(documentID)
      return true
    },
    documentChunks: async (documentID) => [...(chunks.get(documentID) ?? [])],
    async search({ baseIDs, query, limit }) {
      if (!baseIDs.length) return []
      const allowed = new Set(baseIDs)
      const candidates: KnowledgeIndex.Candidate[] = []
      for (const document of documents.values()) {
        if (!allowed.has(document.knowledgeBaseID)) continue
        const base = bases.get(document.knowledgeBaseID)
        if (!base) continue
        const textChunks = chunks.get(document.id) ?? []
        textChunks.forEach((text, chunkIndex) => {
          candidates.push({
            knowledgeBaseID: document.knowledgeBaseID,
            knowledgeBaseName: base.name,
            documentID: document.id,
            documentName: document.name,
            chunkIndex,
            text,
          })
        })
      }
      return KnowledgeIndex.rank(candidates, query, limit)
    },
    close: async () => {},
  }
}
