export * as Knowledge from "./knowledge"

import { z } from "zod"

import { Id } from "./id"

/** Largest document a knowledge base accepts. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024

/** Who can read a knowledge base: its owner and admins, or every signed-in user when `org`. */
export const Visibility = z.enum(["private", "org"])
export type Visibility = z.infer<typeof Visibility>

const Name = z
  .string()
  .trim()
  .min(1, "Use a knowledge base name")
  .max(80, "Use a knowledge base name of at most 80 characters")
  .regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _")

/** Create or replace a knowledge base. */
export const Input = z.object({
  name: Name,
  description: z.string().trim().max(1000, "Keep the description to 1000 characters").default(""),
  visibility: Visibility.default("private"),
})
export type Input = z.infer<typeof Input>

/** One knowledge base, with the number of documents it holds. */
export const Info = z.object({
  id: Id.KnowledgeBase,
  name: Name,
  description: z.string(),
  visibility: Visibility,
  ownerID: Id.User,
  documentCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** One ingested document in a knowledge base. The original bytes stay downloadable; its text is indexed in chunks. */
export const Document = z.object({
  id: Id.KnowledgeDocument,
  knowledgeBaseID: Id.KnowledgeBase,
  name: z.string().min(1),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  chars: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
  uploadedAt: z.string(),
  /** SHA-256 of the uploaded bytes. Absent on documents stored before revisions were recorded. */
  revision: z.string().optional(),
  /** How the passages were built. Reindex rebuilds documents where it differs from what uploads get now. */
  indexVersion: z.string().optional(),
  /**
   * Set while the document is being read by the OCR service or its vectors made in the background (`running`), or after
   * that failed (`failed`, which a retry starts again). Keywords find the passages it has either way; a scan has none
   * until OCR has read it. Absent when nothing is outstanding.
   */
  indexing: z.enum(["running", "failed"]).optional(),
  /** Why the last attempt failed. */
  indexingError: z.string().optional(),
})
export type Document = z.infer<typeof Document>

/** How search ranks passages: keyword only, or keyword plus vector similarity when embeddings are configured. */
export const SearchMode = z.enum(["hybrid", "keyword"])
export type SearchMode = z.infer<typeof SearchMode>

/** Search over readable knowledge bases, optionally narrowed to one base. */
export const SearchQuery = z.object({
  q: z.string().trim().min(1).max(500),
  knowledgeBaseID: Id.KnowledgeBase.optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
  /** `hybrid` (default when omitted) adds vector similarity to keyword ranking when embeddings exist; `keyword` ignores them. */
  mode: SearchMode.optional(),
  workspaceID: z.string().optional(),
})
export type SearchQuery = z.infer<typeof SearchQuery>

/** One matching passage, ranked by keyword relevance and, when embeddings exist, vector similarity. */
export const Hit = z.object({
  knowledgeBaseID: Id.KnowledgeBase,
  knowledgeBaseName: z.string(),
  documentID: Id.KnowledgeDocument,
  documentName: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  score: z.number().nonnegative(),
  text: z.string(),
  /** Headings the passage stands under, outermost first. Absent when the document shows none. */
  heading: z.string().optional(),
  /** Page it is on, from 1. Only paged documents (PDF) have one. */
  page: z.number().int().positive().optional(),
  /** Revision of the document the passage came from. */
  revision: z.string().optional(),
})
export type Hit = z.infer<typeof Hit>

export const DocumentText = z.object({ text: z.string() })
export type DocumentText = z.infer<typeof DocumentText>

/** One source passage a knowledge tool returned and the run recorded as a citation. */
export const Citation = z.object({
  knowledgeBaseID: Id.KnowledgeBase,
  knowledgeBaseName: z.string(),
  documentID: Id.KnowledgeDocument,
  documentName: z.string(),
  chunkIndex: z.number().int().nonnegative(),
  /** The cited passage text, so a reader can check the answer against the source. */
  text: z.string(),
  /** Where the passage was in the document when it was cited. */
  heading: z.string().optional(),
  page: z.number().int().positive().optional(),
  /** Document revision, passage reference and source URI. Absent on citations stored before they were recorded. */
  revision: z.string().optional(),
  passage: z.string().optional(),
  source: z.string().optional(),
  /**
   * Set when served to someone who may not read the passage now, or when it no longer exists. Names and text are then
   * empty: the marker says a source was cited without showing what it said.
   */
  unavailable: z.literal(true).optional(),
})
export type Citation = z.infer<typeof Citation>

/** Search as a run of an agent holding these bases would, for the signed-in user. Bases are comma-separated IDs. */
export const PreviewQuery = z.object({
  q: z.string().trim().min(1).max(500),
  knowledgeBaseIDs: z
    .string()
    .transform((value) => value.split(",").filter(Boolean))
    .pipe(z.array(Id.KnowledgeBase).max(50))
    .optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
  workspaceID: z.string().optional(),
})
export type PreviewQuery = z.infer<typeof PreviewQuery>

/**
 * `hits` is what the run would retrieve. A base that was asked for but that the caller's runs cannot read is
 * `unavailable`, which is not the same as a `searched` base with no matching passage.
 */
export const Preview = z.object({
  hits: z.array(Hit),
  sources: z.array(
    z.object({
      knowledgeBaseID: Id.KnowledgeBase,
      /** Present only when the caller may see the base. */
      name: z.string().optional(),
      status: z.enum(["searched", "unavailable"]),
    }),
  ),
})
export type Preview = z.infer<typeof Preview>

/** What search can rank in one base right now. */
export const IndexStatus = z.object({
  knowledgeBaseID: Id.KnowledgeBase,
  mode: SearchMode,
  /** The configured embedding model; absent when search is keyword only. */
  model: z.string().optional(),
  chunks: z.number().int().nonnegative(),
  documents: z.array(
    z.object({
      documentID: Id.KnowledgeDocument,
      name: z.string(),
      revision: z.string().optional(),
      chunks: z.number().int().nonnegative(),
      uploadedAt: z.string(),
      /**
       * Only keywords find a document until it is `indexed`: `indexing` OCR or vectors are in progress, `failed` ones
       * can be retried and `pending` ones wait for a reindex.
       */
      embedding: z.enum(["indexed", "indexing", "failed", "pending", "off"]),
      /** Why indexing a `failed` document did not finish. */
      error: z.string().optional(),
    }),
  ),
})
export type IndexStatus = z.infer<typeof IndexStatus>

/** Promotes one ready run artifact into a knowledge base as a new document. */
export const PromoteInput = z.object({
  artifactID: z.string().trim().min(1).max(200),
  /** Display name for the new document; defaults to the artifact's filename. */
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine(
      (name) => name !== "." && name !== ".." && !/[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(name),
      "Use a plain filename without separators or control characters",
    )
    .optional(),
})
export type PromoteInput = z.infer<typeof PromoteInput>

/**
 * Outcome of reindexing one knowledge base: documents indexed by an older method or with another context setting are
 * split again, and those missing vectors for the active embedding model are embedded.
 */
export const ReindexResult = z.object({
  /** Embedding model identifier that produced the vectors; absent when none is configured. */
  model: z.string().optional(),
  /** Documents and chunks that were rebuilt or embedded; documents already up to date are skipped. */
  documents: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
})
export type ReindexResult = z.infer<typeof ReindexResult>

/** Core knowledge tool names. They are fixed because permission rules key on them. */
export const TOOL_NAMES = {
  search: "knowledge_search",
  read: "knowledge_read",
} as const

export const TOOLS: readonly string[] = [TOOL_NAMES.search, TOOL_NAMES.read]
