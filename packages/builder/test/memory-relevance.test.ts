/**
 * How good keyword (lexical) memory search is on a small labeled set, for both stores. It reports counts so that any
 * proposal for a semantic index starts from measured misses; nothing here adds one.
 */
import { describe, expect, test } from "bun:test"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { MemoryStore } from "../src/memory-store"
import { PostgresMemoryStore } from "../src/memory-store/postgres"

const ENTRIES = [
  "Prefers window seats on long flights",
  "Allergic to peanuts",
  "Travel budget is 1,000 USD per trip",
  "Books hotels near the train station",
  "Wants invoices in euros",
  "Vegetarian meals only",
  "Flies out of the Hanoi airport",
  "Prefers quiet rooms on high floors",
  "Uses metric units",
  "Likes answers as short bullet lists",
]

/** Each query and the entries (by index) a person would want back. Some share no word with their answer. */
const QUERIES: [string, number[]][] = [
  // Wording shared with the entry.
  ["window seat", [0]],
  ["peanut allergy", [1]],
  ["budget for the trip", [2]],
  ["hotel near station", [3]],
  ["invoice currency euros", [4]],
  ["vegetarian meal", [5]],
  ["which airport do I fly from", [6]],
  ["quiet room", [7]],
  // Same meaning, other words.
  ["food restrictions", [1, 5]],
  ["how much can I spend", [2]],
  ["where do I depart", [6]],
  ["response format", [9]],
]

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL relevance measurement: XONE_TEST_DATABASE_URL is not set")

async function measure(store: MemoryStore.Store) {
  const at = "user:usr_a"
  for (const text of ENTRIES) await store.save(at, text)
  const counts = { queries: QUERIES.length, relevant: 0, returned: 0, hits: 0, answeredFirst: 0 }
  for (const [query, wanted] of QUERIES) {
    const found = (await store.list(at, { query, limit: 3 })).map((entry) => ENTRIES.indexOf(entry.text))
    counts.relevant += wanted.length
    counts.returned += found.length
    counts.hits += found.filter((index) => wanted.includes(index)).length
    if (found[0] !== undefined && wanted.includes(found[0])) counts.answeredFirst++
  }
  return counts
}

describe("lexical memory relevance", () => {
  test("counts on the labeled set: memory store", async () => {
    const counts = await measure(MemoryStore.memory())
    console.log("lexical relevance (memory)", JSON.stringify(counts))
    expect(counts).toEqual({ queries: 12, relevant: 13, returned: 8, hits: 8, answeredFirst: 8 })
  })

  test.skipIf(!databaseURL)("counts on the labeled set: postgres", async () => {
    await using database = await tmpDatabase()
    const store = await PostgresMemoryStore.open(database.url)
    const counts = await measure(store).finally(() => store.close())
    console.log("lexical relevance (postgres)", JSON.stringify(counts))
    expect(counts).toEqual({ queries: 12, relevant: 13, returned: 8, hits: 8, answeredFirst: 8 })
  })
})
