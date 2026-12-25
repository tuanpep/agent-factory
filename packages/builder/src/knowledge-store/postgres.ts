export * as PostgresKnowledgeStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import type { Knowledge } from "@xone/contracts/knowledge"
import { SQL } from "bun"

import { KnowledgeIndex } from "../knowledge-index"
import { KnowledgeStore } from "../knowledge-store"

const STEPS = [
  `CREATE TABLE knowledge_base (
      id          TEXT COLLATE "C" PRIMARY KEY,
      name        TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      visibility  TEXT NOT NULL CHECK (visibility IN ('private', 'org')),
      owner_id    TEXT COLLATE "C" NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX knowledge_base_name ON knowledge_base (lower(name));

    CREATE TABLE knowledge_document (
      id                TEXT COLLATE "C" PRIMARY KEY,
      knowledge_base_id TEXT COLLATE "C" NOT NULL REFERENCES knowledge_base(id) ON DELETE CASCADE,
      name              TEXT NOT NULL,
      content_type      TEXT NOT NULL,
      size_bytes        INTEGER NOT NULL,
      chars             INTEGER NOT NULL,
      chunk_count       INTEGER NOT NULL,
      uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX knowledge_document_name ON knowledge_document (knowledge_base_id, lower(name));
    CREATE INDEX knowledge_document_base ON knowledge_document (knowledge_base_id, uploaded_at, id);

    CREATE TABLE knowledge_chunk (
      document_id       TEXT COLLATE "C" NOT NULL REFERENCES knowledge_document(id) ON DELETE CASCADE,
      knowledge_base_id TEXT COLLATE "C" NOT NULL REFERENCES knowledge_base(id) ON DELETE CASCADE,
      chunk_index       INTEGER NOT NULL,
      text              TEXT NOT NULL,
      PRIMARY KEY (document_id, chunk_index)
    );
    CREATE INDEX knowledge_chunk_base ON knowledge_chunk (knowledge_base_id);`,
  `ALTER TABLE knowledge_chunk
      ADD COLUMN embedding_model TEXT,
      ADD COLUMN embedding JSONB;`,
  `ALTER TABLE knowledge_document ADD COLUMN revision TEXT;`,
  // Search moves into PostgreSQL. The tokenizer matches \`KnowledgeIndex.tokenize\`, with an ICU collation so letters
  // outside ASCII are words whatever locale the database was created with.
  `CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE knowledge_chunk ALTER COLUMN embedding TYPE vector USING
      CASE WHEN jsonb_array_length(embedding) BETWEEN 1 AND 16000 AND NOT embedding @> '[null]'
        THEN embedding::text::vector END;
    CREATE FUNCTION knowledge_tokens(input TEXT) RETURNS TEXT[]
      LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
        SELECT coalesce(array_agg(left(word[1], 512)), '{}')
        FROM regexp_matches(lower(input COLLATE "und-x-icu"), '[[:alnum:]]+', 'g') AS word
      $$;
    ALTER TABLE knowledge_chunk
      ADD COLUMN tokens TEXT[] NOT NULL GENERATED ALWAYS AS (knowledge_tokens(text)) STORED;
    CREATE INDEX knowledge_chunk_tokens ON knowledge_chunk USING gin (tokens);`,
  // BM25 needs every passage's length on each search. The covering index reads the lengths of the searched bases
  // without their text.
  `ALTER TABLE knowledge_chunk
      ADD COLUMN token_count INTEGER NOT NULL GENERATED ALWAYS AS (cardinality(knowledge_tokens(text))) STORED;
    DROP INDEX knowledge_chunk_base;
    CREATE INDEX knowledge_chunk_base ON knowledge_chunk (knowledge_base_id) INCLUDE (token_count);`,
  // Passages know their heading and page, and may carry context that is searched with their text. Generated columns
  // cannot change their expression, so both are rebuilt, with the indexes that go with them.
  `ALTER TABLE knowledge_document ADD COLUMN index_version TEXT;
    ALTER TABLE knowledge_chunk
      ADD COLUMN heading TEXT,
      ADD COLUMN page INTEGER,
      ADD COLUMN context TEXT,
      DROP COLUMN tokens,
      DROP COLUMN token_count;
    DROP INDEX IF EXISTS knowledge_chunk_base;
    ALTER TABLE knowledge_chunk
      ADD COLUMN tokens TEXT[] NOT NULL
        GENERATED ALWAYS AS (knowledge_tokens(coalesce(context || chr(10), '') || text)) STORED,
      ADD COLUMN token_count INTEGER NOT NULL
        GENERATED ALWAYS AS (cardinality(knowledge_tokens(coalesce(context || chr(10), '') || text))) STORED;
    CREATE INDEX knowledge_chunk_tokens ON knowledge_chunk USING gin (tokens);
    CREATE INDEX knowledge_chunk_base ON knowledge_chunk (knowledge_base_id) INCLUDE (token_count);`,
  // Vectors are made after the upload returns, so a document records where that stands. No approximate vector index:
  // see the load test, `test/knowledge.load.ts`.
  `ALTER TABLE knowledge_document
      ADD COLUMN indexing TEXT CHECK (indexing IN ('running', 'failed')),
      ADD COLUMN indexing_error TEXT;
    CREATE INDEX knowledge_document_running ON knowledge_document (uploaded_at, id) WHERE indexing = 'running';`,
]

export const migration: Migrations.Plan = { scope: "knowledge", steps: STEPS }

export async function open(url: string): Promise<KnowledgeStore.Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface BaseRow {
  id: string
  name: string
  description: string
  visibility: string
  owner_id: string
  document_count: number
  created_at: Date | string
  updated_at: Date | string
}

interface DocumentRow {
  id: string
  knowledge_base_id: string
  name: string
  content_type: string
  size_bytes: number
  chars: number
  chunk_count: number
  uploaded_at: Date | string
  revision: string | null
  index_version: string | null
  indexing: string | null
  indexing_error: string | null
}

interface ChunkRow {
  knowledge_base_id: string
  knowledge_base_name: string
  document_id: string
  document_name: string
  chunk_index: number
  text: string
  heading: string | null
  page: number | null
  score: number
  revision: string | null
}

const iso = (value: Date | string) => new Date(value).toISOString()

/** pgvector's text form, or null for a vector that can never be compared: empty or not finite. */
const vectorText = (vector: readonly number[] | undefined) =>
  vector?.length && vector.every(Number.isFinite) ? JSON.stringify(vector) : null

function readBase(row: BaseRow): Knowledge.Info {
  return {
    id: row.id as Knowledge.Info["id"],
    name: row.name,
    description: row.description,
    visibility: row.visibility as Knowledge.Info["visibility"],
    ownerID: row.owner_id as Knowledge.Info["ownerID"],
    documentCount: row.document_count,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

function readDocument(row: DocumentRow): Knowledge.Document {
  return {
    id: row.id as Knowledge.Document["id"],
    knowledgeBaseID: row.knowledge_base_id as Knowledge.Document["knowledgeBaseID"],
    name: row.name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    chars: row.chars,
    chunks: row.chunk_count,
    uploadedAt: iso(row.uploaded_at),
    ...(row.revision === null ? {} : { revision: row.revision }),
    ...(row.index_version === null ? {} : { indexVersion: row.index_version }),
    ...(row.indexing === null ? {} : { indexing: row.indexing as Knowledge.Document["indexing"] }),
    ...(row.indexing_error === null ? {} : { indexingError: row.indexing_error }),
  }
}

function readHit(row: ChunkRow): Knowledge.Hit {
  return {
    knowledgeBaseID: row.knowledge_base_id as Knowledge.Hit["knowledgeBaseID"],
    knowledgeBaseName: row.knowledge_base_name,
    documentID: row.document_id as Knowledge.Hit["documentID"],
    documentName: row.document_name,
    chunkIndex: row.chunk_index,
    score: row.score,
    text: row.text,
    ...(row.heading === null ? {} : { heading: row.heading }),
    ...(row.page === null ? {} : { page: row.page }),
    ...(row.revision === null ? {} : { revision: row.revision }),
  }
}

function requireVectors(chunks: number, embedding: KnowledgeStore.ChunkEmbedding | undefined) {
  if (embedding && embedding.vectors.length !== chunks)
    throw new Error(`Expected ${chunks} embedding vectors, received ${embedding.vectors.length}`)
}

/** Rows written by one statement: a large document is many passages, and each statement is a round trip. */
const BATCH_ROWS = 200

const batches = <T>(rows: readonly T[]) =>
  Array.from({ length: Math.ceil(rows.length / BATCH_ROWS) }, (_, index) =>
    rows.slice(index * BATCH_ROWS, (index + 1) * BATCH_ROWS),
  )

async function insertChunks(
  tx: SQL,
  document: Knowledge.Document,
  chunks: readonly KnowledgeStore.Chunk[],
  embedding: KnowledgeStore.ChunkEmbedding | undefined,
) {
  const rows = chunks.map((chunk, index) => {
    const { text, heading, page, context } = KnowledgeStore.passage(chunk)
    // A split can cut a surrogate pair in two, and jsonb refuses half of one.
    return {
      chunk_index: index,
      text: text.toWellFormed(),
      heading: heading?.toWellFormed(),
      page,
      context: context?.toWellFormed(),
      embedding: vectorText(embedding?.vectors[index]),
    }
  })
  for (const batch of batches(rows)) {
    await tx`INSERT INTO knowledge_chunk
      (document_id, knowledge_base_id, chunk_index, text, heading, page, context, embedding_model, embedding)
      SELECT ${document.id}, ${document.knowledgeBaseID}, r.chunk_index, r.text, r.heading, r.page, r.context,
        ${embedding?.model ?? null}, r.embedding::vector
      FROM jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb)
        AS r(chunk_index int, text text, heading text, page int, context text, embedding text)`
  }
}

export function connect(sql: SQL): KnowledgeStore.Store {
  const baseColumns = sql`b.id, b.name, b.description, b.visibility, b.owner_id,
    (SELECT count(*) FROM knowledge_document d WHERE d.knowledge_base_id = b.id)::int AS document_count,
    b.created_at, b.updated_at`
  const documentColumns = sql`d.id, d.knowledge_base_id, d.name, d.content_type, d.size_bytes, d.chars,
    d.chunk_count, d.uploaded_at, d.revision, d.index_version, d.indexing, d.indexing_error`
  const getBase = async (id: string): Promise<Knowledge.Info | undefined> => {
    const rows: BaseRow[] = await sql`SELECT ${baseColumns} FROM knowledge_base b WHERE b.id = ${id}`
    return rows[0] && readBase(rows[0])
  }
  return {
    async listBases() {
      const rows: BaseRow[] = await sql`SELECT ${baseColumns} FROM knowledge_base b
        ORDER BY lower(b.name), b.id`
      return rows.map(readBase)
    },
    getBase,
    async createBase(base) {
      const rows: BaseRow[] = await sql`INSERT INTO knowledge_base
        (id, name, description, visibility, owner_id, created_at, updated_at)
        VALUES (${base.id}, ${base.name}, ${base.description}, ${base.visibility}, ${base.ownerID},
          ${base.createdAt}::timestamptz, ${base.updatedAt}::timestamptz)
        RETURNING id, name, description, visibility, owner_id, 0::int AS document_count, created_at, updated_at`
      return readBase(rows[0]!)
    },
    async updateBase(base) {
      const rows: unknown[] = await sql`UPDATE knowledge_base SET
          name = ${base.name}, description = ${base.description}, visibility = ${base.visibility},
          updated_at = ${base.updatedAt}::timestamptz
        WHERE id = ${base.id} RETURNING id`
      if (!rows.length) throw new Error(`Knowledge base ${base.id} does not exist`)
      return (await getBase(base.id))!
    },
    async removeBase(id) {
      const rows: unknown[] = await sql`DELETE FROM knowledge_base WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    async listDocuments(knowledgeBaseID) {
      const rows: DocumentRow[] = await sql`SELECT ${documentColumns} FROM knowledge_document d
        WHERE d.knowledge_base_id = ${knowledgeBaseID} ORDER BY d.uploaded_at, d.id`
      return rows.map(readDocument)
    },
    async getDocument(id) {
      const rows: DocumentRow[] = await sql`SELECT ${documentColumns} FROM knowledge_document d WHERE d.id = ${id}`
      return rows[0] && readDocument(rows[0])
    },
    async addDocument(document, textChunks, embedding) {
      requireVectors(textChunks.length, embedding)
      await Database.transaction(sql, async (tx) => {
        await tx`INSERT INTO knowledge_document
          (id, knowledge_base_id, name, content_type, size_bytes, chars, chunk_count, uploaded_at, revision,
            index_version, indexing, indexing_error)
          VALUES (${document.id}, ${document.knowledgeBaseID}, ${document.name}, ${document.contentType},
            ${document.sizeBytes}, ${document.chars}, ${document.chunks}, ${document.uploadedAt}::timestamptz,
            ${document.revision ?? null}, ${document.indexVersion ?? null}, ${document.indexing ?? null},
            ${document.indexingError ?? null})`
        await insertChunks(tx, document, textChunks, embedding)
      })
      return document
    },
    async replaceChunks(document, textChunks, embedding) {
      requireVectors(textChunks.length, embedding)
      return Database.transaction(sql, async (tx) => {
        const rows: unknown[] = await tx`UPDATE knowledge_document
          SET chunk_count = ${textChunks.length}, chars = ${document.chars}, index_version = ${document.indexVersion ?? null},
            indexing = ${document.indexing ?? null}, indexing_error = ${document.indexingError ?? null}
          WHERE id = ${document.id} RETURNING id`
        if (!rows.length) return false
        await tx`DELETE FROM knowledge_chunk WHERE document_id = ${document.id}`
        await insertChunks(tx, document, textChunks, embedding)
        return true
      })
    },
    async setEmbedding(documentID, embedding) {
      return Database.transaction(sql, async (tx) => {
        const rows: { chunk_count: number }[] =
          await tx`SELECT chunk_count FROM knowledge_document WHERE id = ${documentID} FOR UPDATE`
        const document = rows[0]
        if (!document) return false
        if (embedding && embedding.vectors.length !== document.chunk_count)
          throw new Error(`Expected ${document.chunk_count} embedding vectors, received ${embedding.vectors.length}`)
        if (!embedding) {
          await tx`UPDATE knowledge_chunk SET embedding_model = NULL, embedding = NULL
            WHERE document_id = ${documentID}`
          return true
        }
        const vectors = embedding.vectors.map((vector, index) => ({
          chunk_index: index,
          embedding: vectorText(vector),
        }))
        for (const batch of batches(vectors)) {
          await tx`UPDATE knowledge_chunk c SET embedding_model = ${embedding.model}, embedding = r.embedding::vector
            FROM jsonb_to_recordset(${JSON.stringify(batch)}::text::jsonb) AS r(chunk_index int, embedding text)
            WHERE c.document_id = ${documentID} AND c.chunk_index = r.chunk_index`
        }
        await tx`UPDATE knowledge_document SET indexing = NULL, indexing_error = NULL WHERE id = ${documentID}`
        return true
      })
    },
    async setIndexing(documentID, indexing) {
      const rows: unknown[] = await sql`UPDATE knowledge_document
        SET indexing = ${indexing?.state ?? null},
          indexing_error = ${indexing?.state === "failed" ? indexing.error : null}
        WHERE id = ${documentID} RETURNING id`
      return rows.length > 0
    },
    async runningDocuments() {
      const rows: DocumentRow[] = await sql`SELECT ${documentColumns} FROM knowledge_document d
        WHERE d.indexing = 'running' ORDER BY d.uploaded_at, d.id`
      return rows.map(readDocument)
    },
    async pendingEmbeddings(model, knowledgeBaseID) {
      const rows: DocumentRow[] =
        knowledgeBaseID === undefined
          ? await sql`SELECT ${documentColumns} FROM knowledge_document d
              WHERE EXISTS (
                SELECT 1 FROM knowledge_chunk c
                WHERE c.document_id = d.id AND (c.embedding_model IS NULL OR c.embedding_model <> ${model})
              )
              ORDER BY d.uploaded_at, d.id`
          : await sql`SELECT ${documentColumns} FROM knowledge_document d
              WHERE d.knowledge_base_id = ${knowledgeBaseID}
                AND EXISTS (
                  SELECT 1 FROM knowledge_chunk c
                  WHERE c.document_id = d.id AND (c.embedding_model IS NULL OR c.embedding_model <> ${model})
                )
              ORDER BY d.uploaded_at, d.id`
      return rows.map(readDocument)
    },
    async removeDocument(knowledgeBaseID, documentID) {
      const rows: unknown[] = await sql`DELETE FROM knowledge_document
        WHERE id = ${documentID} AND knowledge_base_id = ${knowledgeBaseID} RETURNING id`
      return rows.length > 0
    },
    async documentChunks(documentID) {
      const rows: { text: string }[] = await sql`SELECT text FROM knowledge_chunk
        WHERE document_id = ${documentID} ORDER BY chunk_index`
      return rows.map((row) => row.text)
    },
    async documentPassages(documentID) {
      const rows: { text: string; heading: string | null; page: number | null; context: string | null }[] =
        await sql`SELECT text, heading, page, context FROM knowledge_chunk
          WHERE document_id = ${documentID} ORDER BY chunk_index`
      return rows.map((row) => ({
        text: row.text,
        ...(row.heading === null ? {} : { heading: row.heading }),
        ...(row.page === null ? {} : { page: row.page }),
        ...(row.context === null ? {} : { context: row.context }),
      }))
    },
    // The same ranking as `KnowledgeIndex.rank`, computed where the chunks are so only the hits are sent back.
    async search({ baseIDs, query, limit, queryVector, embeddingModel }) {
      if (!baseIDs.length || limit <= 0) return []
      const vector = embeddingModel === undefined ? null : vectorText(queryVector)
      const inScope = sql`c.knowledge_base_id IN (
        SELECT jsonb_array_elements_text(${JSON.stringify(baseIDs)}::text::jsonb))`
      const rows: ChunkRow[] = await sql`WITH
        wanted AS MATERIALIZED (SELECT knowledge_tokens(${query}) AS words),
        corpus AS (
          SELECT count(*)::float8 AS passages, sum(c.token_count)::float8 / count(*)::float8 AS average
          FROM knowledge_chunk c
          WHERE ${inScope}
        ),
        matched AS MATERIALIZED (
          SELECT c.document_id, c.chunk_index, c.token_count, word, count(*)::float8 AS occurrences
          FROM knowledge_chunk c
          CROSS JOIN LATERAL unnest(c.tokens) AS word
          WHERE ${inScope} AND c.tokens && (SELECT words FROM wanted) AND word = ANY((SELECT words FROM wanted)::text[])
          GROUP BY c.document_id, c.chunk_index, c.token_count, word
        ),
        rarity AS (
          SELECT word, ln(1 + (corpus.passages - count(*) + 0.5::float8) / (count(*) + 0.5::float8)) AS weight
          FROM matched CROSS JOIN corpus
          GROUP BY word, corpus.passages
        ),
        keyword AS (
          SELECT document_id, chunk_index, score,
            row_number() OVER (ORDER BY score DESC, document_id, chunk_index) AS position
          FROM (
            SELECT document_id, chunk_index, sum(term ORDER BY term) AS score
            FROM (
              SELECT m.document_id, m.chunk_index,
                r.weight * ((m.occurrences * (${KnowledgeIndex.BM25_K1}::float8 + 1)) / (m.occurrences
                  + ${KnowledgeIndex.BM25_K1}::float8 * (1 - ${KnowledgeIndex.BM25_B}::float8
                    + (${KnowledgeIndex.BM25_B}::float8 * m.token_count) / corpus.average))) AS term
              FROM matched m JOIN rarity r USING (word) CROSS JOIN corpus
            ) terms
            GROUP BY document_id, chunk_index
          ) scored
        ),
        semantic AS (
          SELECT document_id, chunk_index,
            row_number() OVER (ORDER BY similarity DESC, document_id, chunk_index) AS position
          FROM (
            -- CASE, not AND: comparing vectors of different dimensions is an error, so it must not be evaluated.
            SELECT c.document_id, c.chunk_index,
              CASE WHEN c.embedding_model = ${embeddingModel ?? null}
                  AND vector_dims(c.embedding) = vector_dims(${vector}::text::vector)
                THEN 1 - (c.embedding <=> ${vector}::text::vector) END AS similarity
            FROM knowledge_chunk c
            WHERE ${inScope} AND ${vector}::text IS NOT NULL
          ) compared
          -- A zero vector compares as NaN, which PostgreSQL sorts above every number.
          WHERE similarity >= ${KnowledgeIndex.MIN_SIMILARITY} AND similarity <> 'NaN'
        ),
        fused AS (
          SELECT document_id, chunk_index,
            CASE WHEN EXISTS (SELECT 1 FROM semantic)
              THEN coalesce(${KnowledgeIndex.KEYWORD_WEIGHT}::float8 / (${KnowledgeIndex.RRF_K}::int + keyword.position), 0)
                + coalesce(${KnowledgeIndex.VECTOR_WEIGHT}::float8 / (${KnowledgeIndex.RRF_K}::int + semantic.position), 0)
              ELSE keyword.score END AS score
          FROM keyword FULL JOIN semantic USING (document_id, chunk_index)
        )
        SELECT c.knowledge_base_id, b.name AS knowledge_base_name, c.document_id, d.name AS document_name,
          c.chunk_index, c.text, c.heading, c.page, f.score, d.revision
        FROM fused f
        JOIN knowledge_chunk c ON c.document_id = f.document_id AND c.chunk_index = f.chunk_index
        JOIN knowledge_base b ON b.id = c.knowledge_base_id
        JOIN knowledge_document d ON d.id = c.document_id
        ORDER BY f.score DESC, c.document_id, c.chunk_index
        LIMIT ${limit}`
      return rows.map(readHit)
    },
    close: async () => {},
  }
}
