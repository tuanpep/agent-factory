export * as MemoryRoutes from "./memory"

import { z } from "zod"

import { Knowledge } from "../knowledge"
import { Memory } from "../memory"

export const memory = {
  /**
   * Memories owned by the signed-in user, across their user and user-agent namespaces. With `runID`, every entry
   * and revision that run produced, newest first, for cleanup after a bad run.
   */
  list: { method: "GET", path: "/api/memory", query: Memory.ListQuery, response: z.array(Memory.Info) },
  /** Promotes a pending memory written after untrusted output to active. */
  approve: {
    method: "POST",
    path: "/api/memory/:memoryID/approve",
    query: Memory.ApproveQuery,
    response: Memory.Info,
  },
  /** Deletes a pending memory without approving it. */
  discard: { method: "POST", path: "/api/memory/:memoryID/discard" },
  /** Per-user memory preference: opting out stops recall and memory tools for this account. */
  preferences: { method: "GET", path: "/api/memory/preferences", response: Memory.Preferences },
  /** Static paths come before `:memoryID` so matching picks them first. */
  updatePreferences: {
    method: "PATCH",
    path: "/api/memory/preferences",
    body: Memory.PreferencesInput,
    response: Memory.Preferences,
  },
  /** Every owned memory and its stored revisions as a JSON download. */
  export: {
    method: "GET",
    path: "/api/memory/export",
    response: Memory.Export,
  },
  /** Edits one owned memory's text or kind, or pins it for always-inject recall. */
  update: {
    method: "PATCH",
    path: "/api/memory/:memoryID",
    body: Memory.OwnUpdateInput,
    response: Memory.Info,
  },
  /** Permanently deletes every memory the signed-in user owns, with all revisions. Opting out stays as it was. */
  purge: { method: "DELETE", path: "/api/memory" },
  /** Every stored revision of one owned memory, oldest first. */
  versions: {
    method: "GET",
    path: "/api/memory/:memoryID/versions",
    response: z.array(Memory.Info),
  },
  /** Forgets one memory; with `purge=true`, permanently deletes it and its version history. */
  remove: { method: "DELETE", path: "/api/memory/:memoryID", query: Memory.RemoveQuery },
} as const

/**
 * An agent's shared memory at `agent:<id>`, maintained by its maintainers. GET lists every active and pending
 * entry. POST seeds text or promotes a personal entry by `memoryID`; PATCH edits or approves one; DELETE purges it.
 */
export const agentMemory = {
  list: { method: "GET", path: "/api/agents/:agentID/memory", response: z.array(Memory.Info) },
  create: {
    method: "POST",
    path: "/api/agents/:agentID/memory",
    body: Memory.SharedCreateInput,
    response: Memory.Info,
  },
  update: {
    method: "PATCH",
    path: "/api/agents/:agentID/memory/:memoryID",
    body: Memory.SharedUpdateInput,
    response: Memory.Info,
  },
  remove: { method: "DELETE", path: "/api/agents/:agentID/memory/:memoryID" },
  /** Aggregate shared and personal memory counts for this agent without private memory text. */
  stats: { method: "GET", path: "/api/agents/:agentID/memory/stats", response: Memory.Stats },
} as const

export const knowledge = {
  /** Knowledge bases the signed-in user can read: their own, org-visible ones and, for admins, all. */
  list: {
    method: "GET",
    path: "/api/knowledge",
    query: z.object({ workspaceID: z.string().optional() }),
    response: z.array(Knowledge.Info),
  },
  create: { method: "POST", path: "/api/knowledge", body: Knowledge.Input, response: Knowledge.Info },
  /** Hybrid (keyword plus vector) search over readable knowledge bases, optionally one base. Declared before `get` because the paths overlap. */
  search: {
    method: "GET",
    path: "/api/knowledge/search",
    query: Knowledge.SearchQuery,
    response: z.array(Knowledge.Hit),
  },
  /** Owner or admin: embeds chunks missing vectors for the configured embedding model in one base. */
  reindex: {
    method: "POST",
    path: "/api/knowledge/:knowledgeBaseID/reindex",
    response: Knowledge.ReindexResult,
  },
  /** Search exactly as a run of the caller would. Declared before `get` because the paths overlap. */
  preview: {
    method: "GET",
    path: "/api/knowledge/preview",
    query: Knowledge.PreviewQuery,
    response: Knowledge.Preview,
  },
  /** What search can currently rank in a base the caller can read. */
  index: { method: "GET", path: "/api/knowledge/:knowledgeBaseID/index", response: Knowledge.IndexStatus },
  get: { method: "GET", path: "/api/knowledge/:knowledgeBaseID", response: Knowledge.Info },
  update: {
    method: "PUT",
    path: "/api/knowledge/:knowledgeBaseID",
    body: Knowledge.Input,
    response: Knowledge.Info,
  },
  remove: { method: "DELETE", path: "/api/knowledge/:knowledgeBaseID" },
  documents: {
    method: "GET",
    path: "/api/knowledge/:knowledgeBaseID/documents",
    response: z.array(Knowledge.Document),
  },
  /**
   * Uploads a document (raw body, `X-File-Name` header, at most `Knowledge.MAX_DOCUMENT_BYTES`); its text is extracted
   * and searchable by keyword on return. Vectors follow in the background: see `Knowledge.Document.indexing`.
   */
  upload: { method: "POST", path: "/api/knowledge/:knowledgeBaseID/documents", response: Knowledge.Document },
  /** Copies one ready artifact the caller can read into a knowledge base as a new indexed document. */
  promote: {
    method: "POST",
    path: "/api/knowledge/:knowledgeBaseID/documents/from-artifact",
    body: Knowledge.PromoteInput,
    response: Knowledge.Document,
  },
  /** Answers with the original uploaded bytes. */
  download: { method: "GET", path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/download" },
  /** The extracted text stored for one document. */
  documentText: {
    method: "GET",
    path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/text",
    response: Knowledge.DocumentText,
  },
  removeDocument: { method: "DELETE", path: "/api/knowledge/:knowledgeBaseID/documents/:documentID" },
  /** Owner or admin: makes the vectors of one document again in the background, after that failed or never ran. */
  retryIndexing: {
    method: "POST",
    path: "/api/knowledge/:knowledgeBaseID/documents/:documentID/retry",
    response: Knowledge.Document,
  },
} as const
