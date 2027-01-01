/**
 * Load test of knowledge search and ingestion on PostgreSQL, to judge whether an approximate vector index is worth
 * adding. Not part of `bun test`. Run it against a throwaway pgvector server:
 *
 *   XONE_TEST_DATABASE_URL=postgres://... bun test/knowledge.load.ts [passages...]
 *
 * Give the container `--shm-size=1g`. Result on 2026-12-25 (1536 dimensions, one base, loaded WSL2 machine), median ms
 * at 1,000 / 10,000 / 30,000 passages: hybrid search 30 / 176 / 1081, of which keyword search alone 22 / 148 / 766 and
 * an exact nearest-20 scan 4 / 32 / 226; HNSW nearest-20 4 / 2 / 4, built in 0.3 / 3.5 / 24 s.
 *
 * Decision: no approximate index. Keywords dominate the time, and search ranks every passage of the searched bases to
 * fuse the two rankings (as `KnowledgeIndex.rank` does), which an index cannot serve. Using one would mean a top-k
 * candidate step, filtered by base, and an expression index per embedding dimension. Look again if one search has to
 * cover far more than 30,000 passages.
 */
import { Id } from "@xone/contracts/id"
import { Knowledge } from "@xone/contracts/knowledge"
import { SQL } from "bun"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { PostgresKnowledgeStore } from "../src/knowledge-store/postgres"

const DIMENSIONS = 1536
const PER_DOCUMENT = 500
const RUNS = 5
const sizes = process.argv.slice(2).map(Number)
const random = () => Array.from({ length: DIMENSIONS }, () => Math.random() - 0.5)
// Embeddings of real text cluster by subject; uniformly random ones would make any approximate index look useless.
const subjects = Array.from({ length: 200 }, random)
const vector = () => {
  const subject = subjects[Math.floor(Math.random() * subjects.length)]!
  return random().map((noise, index) => subject[index]! + noise * 0.6)
}
const words = Array.from({ length: 5000 }, (_, index) => `word${index}`)
const text = () => Array.from({ length: 180 }, () => words[Math.floor(Math.random() ** 2 * words.length)]).join(" ")

/** Median milliseconds of a few calls, after one to warm the cache. */
const timed = async (task: () => Promise<unknown>) => {
  await task()
  const times: number[] = []
  for (let run = 0; run < RUNS; run++) {
    const start = performance.now()
    await task()
    times.push(performance.now() - start)
  }
  return Math.round(times.toSorted((a, b) => a - b)[Math.floor(RUNS / 2)]!)
}

for (const passages of sizes.length ? sizes : [1000, 10_000, 50_000]) {
  await using database = await tmpDatabase()
  const store = await PostgresKnowledgeStore.open(database.url)
  const sql = new SQL(database.url)
  const now = new Date().toISOString()
  const base = await store.createBase(
    Knowledge.Info.parse({
      id: Id.create("knowledgeBase"),
      name: "load",
      description: "",
      visibility: "org",
      ownerID: Id.create("user"),
      documentCount: 0,
      createdAt: now,
      updatedAt: now,
    }),
  )
  const started = performance.now()
  for (let done = 0; done < passages; done += PER_DOCUMENT) {
    const chunks = Array.from({ length: Math.min(PER_DOCUMENT, passages - done) }, text)
    await store.addDocument(
      Knowledge.Document.parse({
        id: Id.create("knowledgeDocument"),
        knowledgeBaseID: base.id,
        name: `${done}.txt`,
        contentType: "text/plain",
        sizeBytes: 1,
        chars: 1,
        chunks: chunks.length,
        uploadedAt: now,
      }),
      chunks,
      { model: "load", vectors: chunks.map(vector) },
    )
  }
  const inserted = Math.round(performance.now() - started)
  await sql`ANALYZE knowledge_chunk`
  const query = vector()
  const search = { baseIDs: [base.id], query: "word10 word200 word3000", limit: 5 }
  const keyword = await timed(() => store.search(search))
  const hybrid = await timed(() => store.search({ ...search, queryVector: query, embeddingModel: "load" }))
  const wanted = JSON.stringify(query)
  const nearest = (): Promise<{ key: string }[]> =>
    sql.unsafe(`SELECT document_id || ':' || chunk_index AS key FROM knowledge_chunk
      ORDER BY (embedding::vector(${DIMENSIONS})) <=> '${wanted}'::vector(${DIMENSIONS}) LIMIT 20`)
  const exact = await nearest()
  const scan = await timed(nearest)
  const building = performance.now()
  await sql.unsafe(`CREATE INDEX load_hnsw ON knowledge_chunk
    USING hnsw ((embedding::vector(${DIMENSIONS})) vector_cosine_ops)`)
  const built = Math.round(performance.now() - building)
  const approximate = await timed(nearest)
  const found = new Set((await nearest()).map((row) => row.key))
  console.log(
    JSON.stringify({
      passages,
      insertMs: inserted,
      keywordMs: keyword,
      hybridMs: hybrid,
      exactNearestMs: scan,
      hnswBuildMs: built,
      hnswNearestMs: approximate,
      hnswRecallAt20: exact.filter((row) => found.has(row.key)).length / 20,
    }),
  )
  await sql.close()
  await store.close()
}
