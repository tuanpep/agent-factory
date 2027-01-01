export * as Search from "./search"

import { KnowledgeIndex } from "../knowledge-index"

/** Common English function words ignored by both PostgreSQL's text search and the in-memory ranker. */
const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "but",
  "by",
  "for",
  "from",
  "has",
  "have",
  "he",
  "her",
  "his",
  "i",
  "in",
  "is",
  "it",
  "its",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "she",
  "so",
  "that",
  "the",
  "their",
  "them",
  "they",
  "this",
  "to",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "would",
  "you",
  "your",
])

/** Lowercase alphanumeric words, Unicode-aware. */
export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** A small English suffix normalizer so singular/plural and common inflections match like tsvector search. */
function stem(word: string): string {
  if (word.length <= 3) return word
  if (word.endsWith("'s")) return word.slice(0, -2)
  let stemmed = word
  if (stemmed.endsWith("ies") && stemmed.length > 4) stemmed = `${stemmed.slice(0, -3)}y`
  else if (stemmed.endsWith("sses")) stemmed = stemmed.slice(0, -2)
  else if (stemmed.endsWith("es") && /(s|x|z|ch|sh)$/.test(stemmed.slice(0, -2))) stemmed = stemmed.slice(0, -2)
  else if (stemmed.endsWith("s") && !stemmed.endsWith("ss")) stemmed = stemmed.slice(0, -1)
  if (stemmed.endsWith("ing") && stemmed.length > 5) stemmed = stemmed.slice(0, -3)
  else if (stemmed.endsWith("ed") && stemmed.length > 4) stemmed = stemmed.slice(0, -2)
  return stemmed
}

/** Distinct meaningful search terms for a query, normalized for the in-memory ranker. */
export function terms(query: string): string[] {
  return [
    ...new Set(
      tokenize(query)
        .filter((word) => !STOP_WORDS.has(word))
        .map(stem)
        .filter((word) => word.length > 0),
    ),
  ]
}

/** An OR tsquery string for PostgreSQL `to_tsquery`, empty when the query has no searchable words. */
export function tsquery(query: string): string {
  return tokenize(query)
    .filter((word) => !STOP_WORDS.has(word))
    .join(" | ")
}

/** Match count and occurrence score of one text for the normalized query terms; undefined when none match. */
export function score(text: string, wanted: readonly string[]): number | undefined {
  if (!wanted.length) return undefined
  const counts = new Map<string, number>()
  for (const word of tokenize(text)) {
    const normalized = stem(word)
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1)
  }
  let matched = 0
  let occurrences = 0
  for (const term of wanted) {
    const count = counts.get(term) ?? 0
    if (!count) continue
    matched++
    occurrences += count
  }
  return matched ? matched * 1000 + occurrences : undefined
}

/** A vector that can be compared: not empty, not zero and finite. */
export const usable = (vector: readonly number[]) =>
  vector.every(Number.isFinite) && vector.some((value) => value !== 0)

/**
 * Hybrid order of two rankings of the same entries by reciprocal rank fusion, as knowledge search fuses them; ties
 * go to the newest entry.
 */
export function fuse<T extends { id: string; updatedAt: string }>(keyword: readonly T[], vector: readonly T[]): T[] {
  const scores = new Map<string, { entry: T; score: number }>()
  for (const ranking of [keyword, vector])
    ranking.forEach((entry, position) => {
      const score = (scores.get(entry.id)?.score ?? 0) + 1 / (KnowledgeIndex.RRF_K + position + 1)
      scores.set(entry.id, { entry, score })
    })
  return [...scores.values()]
    .toSorted(
      (left, right) =>
        right.score - left.score ||
        right.entry.updatedAt.localeCompare(left.entry.updatedAt) ||
        right.entry.id.localeCompare(left.entry.id),
    )
    .map((scored) => scored.entry)
}
