export * as RetrievalEval from "./retrieval-eval"

import path from "node:path"

import { Id } from "@xone/contracts/id"
import { Knowledge } from "@xone/contracts/knowledge"
import { z } from "zod"

import { KnowledgeIndex } from "./knowledge-index"
import { KnowledgeStore } from "./knowledge-store"
import { Reranker } from "./reranker"

/** Ranks at which recall is reported; MRR and nDCG use the last one, which is also how many hits are asked for. */
export const CUTOFFS = [1, 3, 5, 10] as const
const LIMIT = 10

const Expected = z.object({
  /** File in the set's `documents` folder. */
  document: z.string(),
  /** Verbatim text of that document. A hit from it that contains the text is relevant, however it was chunked. */
  quote: z.string().min(1),
})

const Question = z.object({
  id: z.string(),
  language: z.enum(["en", "vi"]),
  category: z.enum([
    "direct",
    "rare-word",
    "distractor",
    "paraphrase",
    "multi-passage",
    "no-diacritics",
    "cross-language",
  ]),
  question: Knowledge.SearchQuery.shape.q,
  /** Passages of one question are in different documents, so one hit never counts for two. */
  expected: z
    .array(Expected)
    .min(1)
    .refine((expected) => new Set(expected.map((entry) => entry.document)).size === expected.length, {
      message: "Expected passages of one question must be in different documents",
    }),
})
export type Question = z.infer<typeof Question>

const Manifest = z.object({
  version: z.number().int().positive(),
  documents: z.array(z.string()).min(1),
  questions: z.array(Question).min(1),
})

export interface Set extends z.infer<typeof Manifest> {
  texts: ReadonlyMap<string, string>
}

/** Reads `set.json` and its documents, refusing a set that could not be scored honestly. */
export async function load(directory: string): Promise<Set> {
  const manifest = Manifest.parse(await Bun.file(path.join(directory, "set.json")).json())
  const texts = new Map(
    await Promise.all(
      manifest.documents.map(
        async (name) => [name, await Bun.file(path.join(directory, "documents", name)).text()] as const,
      ),
    ),
  )
  const ids = manifest.questions.map((question) => question.id)
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index)
  if (repeated) throw new Error(`Question ID ${repeated} is used twice`)
  for (const question of manifest.questions) {
    for (const { document, quote } of question.expected) {
      if (texts.get(document)?.split(quote).length !== 2)
        throw new Error(`${question.id}: the quote must appear exactly once in ${document}: ${quote}`)
    }
  }
  return { ...manifest, texts }
}

export interface Metrics {
  questions: number
  /** Share of a question's expected passages within the top k, averaged over questions. */
  recall: Record<(typeof CUTOFFS)[number], number>
  /** Mean reciprocal rank of the first relevant hit. */
  mrr: number
  /** Normalized discounted cumulative gain with binary relevance. */
  ndcg: number
}

/** Scores questions by the rank of each expected passage, undefined when it was not among the hits. */
export function metrics(ranks: readonly (readonly (number | undefined)[])[]): Metrics {
  const mean = (score: (found: readonly (number | undefined)[]) => number) =>
    ranks.length ? ranks.reduce((total, found) => total + score(found), 0) / ranks.length : 0
  const within = (found: readonly (number | undefined)[], cutoff: number) =>
    found.filter((rank): rank is number => rank !== undefined && rank <= cutoff)
  const gain = (rank: number) => 1 / Math.log2(rank + 1)
  return {
    questions: ranks.length,
    recall: Object.fromEntries(
      CUTOFFS.map((cutoff) => [cutoff, mean((found) => within(found, cutoff).length / found.length)]),
    ) as Metrics["recall"],
    mrr: mean((found) => {
      const hits = within(found, LIMIT)
      return hits.length ? 1 / Math.min(...hits) : 0
    }),
    ndcg: mean((found) => {
      const ideal = Array.from({ length: Math.min(found.length, LIMIT) }, (_, index) => gain(index + 1))
      return (
        within(found, LIMIT).reduce((total, rank) => total + gain(rank), 0) /
        ideal.reduce((total, value) => total + value, 0)
      )
    }),
  }
}

export interface Report {
  version: number
  documents: number
  chunks: number
  overall: Metrics
  byLanguage: Record<string, Metrics>
  byCategory: Record<string, Metrics>
  questions: {
    id: string
    language: Question["language"]
    category: Question["category"]
    /** One per expected passage, from 1; null when not retrieved. */
    ranks: (number | null)[]
  }[]
  /** Expected passages that no chunk holds whole, so no ranking can find them. */
  unreachable: { id: string; document: string; quote: string }[]
  /** Time the reranker added per question, in milliseconds, and how often the search order was kept instead. */
  reranker?: { p50: number; p95: number; max: number; fallbacks: number }
}

export interface Options {
  /** The store whose ranking is measured; it must be empty. Defaults to the memory adapter. */
  store?: KnowledgeStore.Store
  /** How documents are split before indexing. Defaults to what ingestion uses. */
  chunk?: (text: string, name: string) => readonly KnowledgeStore.Chunk[]
  /** Whether passages carry their document name and headings, as the `knowledge.context` setting does. Default on. */
  context?: boolean
  /** Reorders the first `candidates` hits of each question, as the `knowledge.reranker` setting does. */
  reranker?: { port: Reranker.Port; candidates: number; timeoutMs: number }
}

/** Indexes the set's documents into one knowledge base and asks every question. */
export async function run(set: Set, options: Options = {}): Promise<Report> {
  const store = options.store ?? KnowledgeStore.memory()
  const now = new Date().toISOString()
  const base = await store.createBase({
    id: Id.create("knowledgeBase"),
    name: "retrieval-eval",
    description: "",
    visibility: "private",
    ownerID: Id.create("user"),
    documentCount: 0,
    createdAt: now,
    updatedAt: now,
  })
  const chunks = new Map<string, readonly KnowledgeStore.Chunk[]>()
  // Ties rank by document ID, so IDs follow the manifest order to give the same result on every run.
  for (const [index, name] of set.documents.entries()) {
    const text = set.texts.get(name)!
    const pieces = options.chunk
      ? options.chunk(text, name)
      : KnowledgeIndex.chunk(text, options.context === false ? {} : { name })
    chunks.set(name, pieces)
    await store.addDocument(
      {
        id: `knd_00000000-0000-7000-8000-${String(index).padStart(12, "0")}`,
        knowledgeBaseID: base.id,
        name,
        contentType: "text/plain",
        sizeBytes: new TextEncoder().encode(text).byteLength,
        chars: text.length,
        chunks: pieces.length,
        uploadedAt: now,
      },
      pieces,
    )
  }
  const questions: Report["questions"] = []
  const reranker = options.reranker
  const latencies: number[] = []
  let fallbacks = 0
  for (const { id, language, category, question, expected } of set.questions) {
    const limit = reranker ? Math.max(LIMIT, reranker.candidates) : LIMIT
    let hits = await store.search({ baseIDs: [base.id], query: question, limit })
    if (reranker && hits.length > 1) {
      const started = performance.now()
      const text = (hit: (typeof hits)[number]) =>
        [...(options.context === false ? [] : [hit.documentName, hit.heading]), hit.text].filter(Boolean).join("\n")
      hits = await Reranker.reorder(reranker.port, {
        query: question,
        items: hits,
        text,
        timeoutMs: reranker.timeoutMs,
      }).catch(() => {
        fallbacks++
        return hits
      })
      latencies.push(performance.now() - started)
    }
    hits = hits.slice(0, LIMIT)
    const ranks = expected.map(({ document, quote }) => {
      const index = hits.findIndex((hit) => hit.documentName === document && hit.text.includes(quote))
      return index < 0 ? null : index + 1
    })
    questions.push({ id, language, category, ranks })
  }
  const score = (selected: Report["questions"]) =>
    metrics(selected.map((question) => question.ranks.map((rank) => rank ?? undefined)))
  const grouped = (key: "language" | "category") =>
    Object.fromEntries(
      Object.entries(Object.groupBy(questions, (question) => question[key])).map(([name, group]) => [
        name,
        score(group!),
      ]),
    )
  const sorted = latencies.toSorted((a, b) => a - b)
  const percentile = (share: number) => Math.round(sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0)
  return {
    ...(reranker
      ? { reranker: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1), fallbacks } }
      : {}),
    version: set.version,
    documents: set.documents.length,
    chunks: [...chunks.values()].reduce((total, pieces) => total + pieces.length, 0),
    overall: score(questions),
    byLanguage: grouped("language"),
    byCategory: grouped("category"),
    questions,
    unreachable: set.questions.flatMap(({ id, expected }) =>
      expected
        .filter(
          ({ document, quote }) =>
            !chunks.get(document)!.some((piece) => KnowledgeStore.passage(piece).text.includes(quote)),
        )
        .map(({ document, quote }) => ({ id, document, quote })),
    ),
  }
}

/** The report as a Markdown table, followed by the questions with a passage missing from the top 5. */
export function format(report: Report): string {
  const rows = [
    ["all", report.overall] as const,
    ...Object.entries(report.byLanguage),
    ...Object.entries(report.byCategory),
  ]
  const missed = report.questions.filter((question) => question.ranks.some((rank) => rank === null || rank > 5))
  return [
    `Retrieval set v${report.version}: ${report.documents} documents, ${report.chunks} chunks`,
    ...(report.reranker
      ? [
          `Reranker latency: p50 ${report.reranker.p50} ms, p95 ${report.reranker.p95} ms, ` +
            `max ${report.reranker.max} ms, ${report.reranker.fallbacks} fallbacks to search order`,
        ]
      : []),
    "",
    `| group | questions | ${CUTOFFS.map((cutoff) => `recall@${cutoff}`).join(" | ")} | MRR@${LIMIT} | nDCG@${LIMIT} |`,
    `|---|${"--:|".repeat(CUTOFFS.length + 3)}`,
    ...rows.map(([name, scored]) => {
      const values = [...CUTOFFS.map((cutoff) => scored.recall[cutoff]), scored.mrr, scored.ndcg]
      return `| ${name} | ${scored.questions} | ${values.map((value) => value.toFixed(3)).join(" | ")} |`
    }),
    "",
    `Missing from the top 5 (rank of each expected passage, - when not in the top ${LIMIT}):`,
    ...missed.map(
      (question) => `  ${question.id} ${question.category}: ${question.ranks.map((rank) => rank ?? "-").join(", ")}`,
    ),
    ...(report.unreachable.length ? ["", "Split across chunks, so unreachable:"] : []),
    ...report.unreachable.map((entry) => `  ${entry.id} ${entry.document}: ${entry.quote}`),
  ].join("\n")
}
