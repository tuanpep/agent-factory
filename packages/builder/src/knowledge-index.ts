export * as KnowledgeIndex from "./knowledge-index"

import type { Knowledge } from "@xone/contracts/knowledge"

/** Largest text a single indexed chunk holds before it is split. */
export const CHUNK_CHARS = 1200
/** Characters carried from the end of one chunk into the start of the next so a split never loses context. */
export const CHUNK_OVERLAP = 150

/** Splits extracted document text into overlapping chunks, preferring paragraph, line and word boundaries. */
export function chunk(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim()
  if (!normalized) return []
  const pieces: string[] = []
  let start = 0
  while (start < normalized.length) {
    const hardEnd = Math.min(start + CHUNK_CHARS, normalized.length)
    const end = hardEnd < normalized.length ? breakPoint(normalized, start, hardEnd) : hardEnd
    const piece = normalized.slice(start, end).trim()
    if (piece) pieces.push(piece)
    if (end >= normalized.length) break
    start = Math.max(end - CHUNK_OVERLAP, start + 1)
  }
  return pieces.length ? pieces : [normalized]
}

function breakPoint(text: string, start: number, hardEnd: number) {
  const from = start + Math.floor((hardEnd - start) / 2)
  const slice = text.slice(from, hardEnd)
  const paragraph = slice.lastIndexOf("\n\n")
  if (paragraph >= 0) return from + paragraph + 2
  const line = slice.lastIndexOf("\n")
  if (line >= 0) return from + line + 1
  const space = slice.lastIndexOf(" ")
  if (space >= 0) return from + space + 1
  return hardEnd
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export interface Candidate {
  knowledgeBaseID: string
  knowledgeBaseName: string
  documentID: string
  documentName: string
  chunkIndex: number
  text: string
}

/**
 * Keyword ranking shared by the memory and PostgreSQL adapters: every passage matching at least one query word
 * scores by how many distinct query words it contains, then by total occurrences. Deterministic tie-break by
 * document ID and chunk index.
 */
export function rank(candidates: readonly Candidate[], query: string, limit: number): Knowledge.Hit[] {
  const wanted = [...new Set(tokenize(query))]
  if (!wanted.length || limit <= 0) return []
  const hits: Knowledge.Hit[] = []
  for (const candidate of candidates) {
    const words = tokenize(candidate.text)
    const counts = new Map<string, number>()
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
    let matched = 0
    let occurrences = 0
    for (const token of wanted) {
      const count = counts.get(token) ?? 0
      if (!count) continue
      matched++
      occurrences += count
    }
    if (!matched) continue
    hits.push({
      knowledgeBaseID: candidate.knowledgeBaseID as Knowledge.Hit["knowledgeBaseID"],
      knowledgeBaseName: candidate.knowledgeBaseName,
      documentID: candidate.documentID as Knowledge.Hit["documentID"],
      documentName: candidate.documentName,
      chunkIndex: candidate.chunkIndex,
      score: matched * 1000 + occurrences,
      text: candidate.text,
    })
  }
  return hits
    .toSorted(
      (left, right) =>
        right.score - left.score ||
        left.documentID.localeCompare(right.documentID) ||
        left.chunkIndex - right.chunkIndex,
    )
    .slice(0, limit)
}
