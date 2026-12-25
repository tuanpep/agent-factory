export * as KnowledgeIndex from "./knowledge-index"

import type { Knowledge } from "@xone/contracts/knowledge"

/** Largest text a single indexed chunk holds before it is split. */
export const CHUNK_CHARS = 1200
/** Characters carried from the end of one chunk into the start of the next so a split never loses context. */
export const CHUNK_OVERLAP = 150

/** Longest line that can be a heading in text without Markdown markers. */
const HEADING_CHARS = 80
/** How documents are split. Bump it when the same text would be split or described differently, so reindex rebuilds. */
const CHUNKER = 2

/** One indexed passage of a document. */
export interface Passage {
  /** Verbatim document text: what is shown and cited. */
  text: string
  /** The headings the passage stands under, outermost first. */
  heading?: string
  /** Page of a paged document, from 1. */
  page?: number
  /** Where the passage sits, searched and embedded with it but never shown as its text. */
  context?: string
}

/** What a document was indexed with, so reindex can tell which documents to rebuild. */
export function version(context: boolean): string {
  return context ? `${CHUNKER}+context` : `${CHUNKER}`
}

/** A passage as search reads it: its added context, then its text. */
export function indexed(passage: Pick<Passage, "text" | "context">): string {
  return passage.context ? `${passage.context}\n${passage.text}` : passage.text
}

/**
 * Splits a document along its structure: each heading starts a passage, and a section too long for one is split into
 * overlapping pieces at paragraph, line or word boundaries. Give a paged document as its pages: a passage never crosses
 * one, so its page is exact. With `name`, each passage also gets the context that its own text does not say: the
 * document's name and the headings above it.
 */
export function chunk(source: string | readonly string[], options: { name?: string } = {}): Passage[] {
  const paged = typeof source !== "string"
  const title = options.name?.replace(/\.[a-z0-9]{1,8}$/i, "")
  return sections(paged ? source : [source]).flatMap((section) =>
    split(section.text).map((text) => {
      const context =
        title === undefined
          ? undefined
          : [title, ...section.headings.filter((heading) => !text.includes(heading))].join("\n")
      return {
        text,
        ...(section.headings.length ? { heading: section.headings.join(" > ") } : {}),
        ...(paged ? { page: section.page } : {}),
        ...(context === undefined ? {} : { context }),
      }
    }),
  )
}

interface Section {
  headings: string[]
  page: number
  text: string
}

function sections(pages: readonly string[]): Section[] {
  const lines = pages.flatMap((page, index) =>
    page
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((text) => ({ text, page: index + 1 })),
  )
  const headings = headingLines(lines.map((line) => line.text))
  const found: Section[] = []
  let stack: { level: number; title: string }[] = []
  let open: { lines: string[]; page: number; body: boolean } = { lines: [], page: 1, body: false }
  const close = () => {
    const text = open.lines.join("\n").trim()
    if (text) found.push({ headings: stack.map((entry) => entry.title), page: open.page, text })
  }
  lines.forEach((line, index) => {
    const heading = headings.get(index)
    // Headings with nothing under them stay with what follows, so no passage is a bare title.
    if (open.body && (heading || line.page !== open.page)) {
      close()
      open = { lines: [], page: line.page, body: false }
    }
    if (!open.body) open.page = line.page
    if (heading) stack = [...stack.filter((entry) => entry.level < heading.level), heading]
    else if (line.text.trim()) open.body = true
    open.lines.push(line.text)
  })
  close()
  return found
}

/**
 * Which lines are headings, by line number. Markdown markers decide when a document has them. Otherwise a heading is a
 * short line on its own, without closing punctuation, that opens the document or is followed by a longer paragraph.
 */
function headingLines(lines: readonly string[]): Map<number, { level: number; title: string }> {
  let fenced = false
  const marked = lines.flatMap((line, index): [number, { level: number; title: string }][] => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const match = fenced ? null : /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line)
    return match?.[2] ? [[index, { level: match[1]!.length, title: match[2] }]] : []
  })
  if (marked.length) return new Map(marked)
  const blocks: { start: number; lines: string[] }[] = []
  lines.forEach((line, index) => {
    if (!line.trim()) return
    if (index > 0 && lines[index - 1]!.trim()) blocks.at(-1)!.lines.push(line)
    else blocks.push({ start: index, lines: [line] })
  })
  const short = (block: { lines: string[] }) => {
    const line = block.lines[0]!.trim()
    return (
      block.lines.length === 1 &&
      line.length <= HEADING_CHARS &&
      /\p{L}/u.test(line) &&
      !/[.!?:;,…]$/.test(line) &&
      !/^([-*+•|>{}[\]<]|\d+[.)]\s)/.test(line) &&
      !line.includes("\t")
    )
  }
  return new Map(
    blocks.flatMap((block, index): [number, { level: number; title: string }][] => {
      const next = blocks[index + 1]
      if (!next || !short(block) || (index > 0 && short(next))) return []
      return [[block.start, { level: index === 0 ? 1 : 2, title: block.lines[0]!.trim() }]]
    }),
  )
}

/** Overlapping pieces of one section, none longer than a chunk. */
function split(text: string): string[] {
  const pieces: string[] = []
  let start = 0
  while (start < text.length) {
    const hardEnd = Math.min(start + CHUNK_CHARS, text.length)
    const end = hardEnd < text.length ? breakPoint(text, start, hardEnd) : hardEnd
    const piece = text.slice(start, end).trim()
    if (piece) pieces.push(piece)
    if (end >= text.length) break
    start = Math.max(end - CHUNK_OVERLAP, start + 1)
  }
  return pieces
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

/** Reciprocal-rank-fusion constant: larger values dampen the advantage of the top rank. */
export const RRF_K = 60
/** Minimum cosine similarity a passage without a keyword match needs to enter hybrid results. */
export const MIN_SIMILARITY = 0.2
/** Default relative contributions of keyword and vector rank in hybrid search. */
export const KEYWORD_WEIGHT = 1
export const VECTOR_WEIGHT = 1
/** BM25 term-frequency saturation and length normalization, at their customary values. */
export const BM25_K1 = 1.2
export const BM25_B = 0.75

export interface Candidate {
  knowledgeBaseID: string
  knowledgeBaseName: string
  documentID: string
  documentName: string
  chunkIndex: number
  text: string
  heading?: string
  page?: number
  /** Searched with the text; see `Passage`. */
  context?: string
  revision?: string
  /** Vector for the query's embedding model, when one is stored for this chunk. */
  embedding?: readonly number[]
}

export interface HybridOptions {
  /** Query vector from the same embedding model as the candidate embeddings. */
  vector: readonly number[]
  keywordWeight?: number
  vectorWeight?: number
  minSimilarity?: number
}

/** Cosine similarity of two vectors, or undefined when their dimensions differ or either is empty, zero or invalid. */
export function cosine(left: readonly number[], right: readonly number[]): number | undefined {
  if (!left.length || left.length !== right.length) return undefined
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!
    const b = right[index]!
    if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined
    dot += a * b
    leftNorm += a * a
    rightNorm += b * b
  }
  if (leftNorm === 0 || rightNorm === 0) return undefined
  return dot / Math.sqrt(leftNorm * rightNorm)
}

/**
 * The ranking of knowledge search. The memory adapter runs it and the PostgreSQL adapter does the same in SQL. Keyword
 * matches score by BM25 over the distinct query words: rarer words weigh more, repeats add less each time and longer
 * passages are discounted. Word rarity and average length are those of `candidates`, so they must be every passage
 * in the searched bases and nothing else. With a query vector, hybrid search fuses the keyword and cosine-similarity
 * rankings with reciprocal rank fusion; passages with no keyword match need at least `minSimilarity` cosine
 * similarity. Deterministic tie-break by document ID and chunk index.
 */
export function rank(
  candidates: readonly Candidate[],
  query: string,
  limit: number,
  hybrid?: HybridOptions,
): Knowledge.Hit[] {
  if (limit <= 0) return []
  const wanted = [...new Set(tokenize(query))]
  const keywordHits = keywordMatches(candidates, wanted)
  if (!hybrid) return rankedHits(candidates, keywordHits, limit)
  const vectorHits = vectorMatches(candidates, hybrid.vector, hybrid.minSimilarity ?? MIN_SIMILARITY)
  // With no vectors to compare, hybrid search is keyword search: keep the original keyword scores.
  if (!vectorHits.length) return rankedHits(candidates, keywordHits, limit)
  const keywordRanks = new Map(keywordHits.map((hit, position) => [hit.index, position + 1]))
  const vectorRanks = new Map(vectorHits.map((hit, position) => [hit.index, position + 1]))
  const keywordWeight = hybrid.keywordWeight ?? KEYWORD_WEIGHT
  const vectorWeight = hybrid.vectorWeight ?? VECTOR_WEIGHT
  const fused = [...new Set([...keywordRanks.keys(), ...vectorRanks.keys()])]
    .map((index) => {
      const keyword = keywordRanks.get(index)
      const vector = vectorRanks.get(index)
      return {
        index,
        score:
          (keyword === undefined ? 0 : keywordWeight / (RRF_K + keyword)) +
          (vector === undefined ? 0 : vectorWeight / (RRF_K + vector)),
      }
    })
    .toSorted((left, right) => compareScored(candidates, left, right))
  return fused.slice(0, limit).map((entry) => hitOf(candidates[entry.index]!, entry.score))
}

interface Scored {
  index: number
  score: number
}

function keywordMatches(candidates: readonly Candidate[], wanted: readonly string[]): Scored[] {
  if (!wanted.length) return []
  const passages = candidates.map((candidate) => {
    const words = tokenize(indexed(candidate))
    const counts = new Map<string, number>()
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
    return { length: words.length, counts }
  })
  const average = passages.reduce((total, passage) => total + passage.length, 0) / passages.length
  const rarity = new Map(
    wanted.map((word) => {
      const found = passages.filter((passage) => passage.counts.has(word)).length
      return [word, Math.log(1 + (passages.length - found + 0.5) / (found + 0.5))]
    }),
  )
  const hits: Scored[] = []
  passages.forEach(({ length, counts }, index) => {
    const terms = wanted.flatMap((word) => {
      const count = counts.get(word)
      if (!count) return []
      const saturation = count + BM25_K1 * (1 - BM25_B + (BM25_B * length) / average)
      return [rarity.get(word)! * ((count * (BM25_K1 + 1)) / saturation)]
    })
    // Smallest first, as in SQL: a floating-point sum depends on its order and both adapters must get the same one.
    if (terms.length) hits.push({ index, score: terms.toSorted((a, b) => a - b).reduce((sum, term) => sum + term, 0) })
  })
  return hits.toSorted((left, right) => compareScored(candidates, left, right))
}

function vectorMatches(candidates: readonly Candidate[], query: readonly number[], minSimilarity: number): Scored[] {
  const hits: Scored[] = []
  candidates.forEach((candidate, index) => {
    if (!candidate.embedding) return
    const similarity = cosine(candidate.embedding, query)
    if (similarity === undefined || similarity < minSimilarity) return
    hits.push({ index, score: similarity })
  })
  return hits.toSorted((left, right) => compareScored(candidates, left, right))
}

function compareScored(candidates: readonly Candidate[], left: Scored, right: Scored) {
  const leftCandidate = candidates[left.index]!
  const rightCandidate = candidates[right.index]!
  return (
    right.score - left.score ||
    leftCandidate.documentID.localeCompare(rightCandidate.documentID) ||
    leftCandidate.chunkIndex - rightCandidate.chunkIndex
  )
}

function rankedHits(candidates: readonly Candidate[], scored: readonly Scored[], limit: number): Knowledge.Hit[] {
  return scored.slice(0, limit).map((entry) => hitOf(candidates[entry.index]!, entry.score))
}

function hitOf(candidate: Candidate, score: number): Knowledge.Hit {
  return {
    knowledgeBaseID: candidate.knowledgeBaseID as Knowledge.Hit["knowledgeBaseID"],
    knowledgeBaseName: candidate.knowledgeBaseName,
    documentID: candidate.documentID as Knowledge.Hit["documentID"],
    documentName: candidate.documentName,
    chunkIndex: candidate.chunkIndex,
    score,
    text: candidate.text,
    ...(candidate.heading === undefined ? {} : { heading: candidate.heading }),
    ...(candidate.page === undefined ? {} : { page: candidate.page }),
    ...(candidate.revision === undefined ? {} : { revision: candidate.revision }),
  }
}

/** A document's revision: the digest of its uploaded bytes. */
export function revision(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
}

/**
 * Whether a stored citation still points at its evidence, given the document as it is now. A document's bytes never
 * change, so the cited text is gone only with the document; reindexing renumbers passages, so the number is not checked.
 * Citations without a revision predate it and are judged by the rest.
 */
export function holds(citation: Knowledge.Citation, document: Knowledge.Document | undefined): boolean {
  return (
    document !== undefined &&
    document.knowledgeBaseID === citation.knowledgeBaseID &&
    (citation.revision === undefined || document.revision === undefined || citation.revision === document.revision)
  )
}

/** The marker served in place of a citation whose evidence may not be shown. It names nothing and quotes nothing. */
export function unavailable(citation: Knowledge.Citation): Knowledge.Citation {
  return {
    knowledgeBaseID: citation.knowledgeBaseID,
    knowledgeBaseName: "",
    documentID: citation.documentID,
    documentName: "",
    chunkIndex: citation.chunkIndex,
    text: "",
    unavailable: true,
  }
}

/** Index status of one base. `pending` are the documents missing vectors for `model`. */
export function status(
  knowledgeBaseID: Knowledge.Info["id"],
  documents: readonly Knowledge.Document[],
  embedding: { model: string; pending: ReadonlySet<string> } | undefined,
  /** An OCR service is configured, so documents have background work even without an embedding model. */
  ocr = false,
): Knowledge.IndexStatus {
  return {
    knowledgeBaseID,
    mode: embedding ? "hybrid" : "keyword",
    ...(embedding ? { model: embedding.model } : {}),
    chunks: documents.reduce((total, document) => total + document.chunks, 0),
    documents: documents.map((document) => ({
      documentID: document.id,
      name: document.name,
      ...(document.revision === undefined ? {} : { revision: document.revision }),
      chunks: document.chunks,
      uploadedAt: document.uploadedAt,
      embedding:
        document.indexing && (embedding || ocr)
          ? document.indexing === "running"
            ? "indexing"
            : "failed"
          : !embedding
            ? "off"
            : embedding.pending.has(document.id)
              ? "pending"
              : "indexed",
      ...((embedding || ocr) && document.indexingError !== undefined ? { error: document.indexingError } : {}),
    })),
  }
}
