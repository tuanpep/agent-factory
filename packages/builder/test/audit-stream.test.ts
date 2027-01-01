/** AGE-108: numbering on both stream stores, push with retries and a signature, and no secret in a record. */
import { afterEach, describe, expect, test } from "bun:test"
import { Settings } from "@xone/contracts/settings"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { AuditStore } from "../src/audit-store"
import { PostgresAuditStore } from "../src/audit-store/postgres"
import { AuditStreamStore, type Entry } from "../src/audit-stream-store"
import { PostgresAuditStreamStore } from "../src/audit-stream-store/postgres"
import { AuditStreamView } from "../src/audit-stream"
import { RunFactStore } from "../src/run-fact-store"
import { WebhookSignature } from "../src/webhook-signature"

if (!url) console.log("Skipping the PostgreSQL audit stream tests: XONE_TEST_DATABASE_URL is not set")

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const entry = (key: string, extra: Partial<Entry> = {}): Entry => ({
  key,
  time: "2027-01-01T00:00:00.000Z",
  category: "account",
  action: "auth.signed_in",
  actor: "usr_a",
  account: null,
  target: "usr_a",
  result: "ok",
  detail: {},
  ...extra,
})

const adapters = {
  memory: async () => ({ stream: AuditStreamStore.memory(), audit: AuditStore.memory() }),
  postgres: async () => {
    const database = await tmpDatabase()
    const stream = await PostgresAuditStreamStore.open(database.url)
    const audit = await PostgresAuditStore.open(database.url)
    cleanup.push(async () => {
      await stream.close()
      await audit.close()
      await database[Symbol.asyncDispose]()
    })
    return { stream, audit }
  },
}

Object.entries(adapters).forEach(([name, open]) => {
  describe.skipIf(name === "postgres" && !url)(`audit stream store: ${name}`, () => {
    test("numbers a record once, filters, and pages by time", async () => {
      const { stream } = await open()
      await stream.append([entry("a"), entry("b", { time: "2027-01-03T00:00:00.000Z", actor: "usr_b" })])
      await stream.append([entry("a"), entry("c", { time: "2027-01-02T00:00:00.000Z", result: "error", runID: "r" })])

      const all = await stream.search({ after: 0 }, 10)
      expect(all.map((record) => record.time.slice(8, 10))).toEqual(["01", "03", "02"])
      expect(new Set(all.map((record) => record.seq)).size).toBe(3)
      const newest = await stream.search({}, 2)
      expect(newest.map((record) => record.time.slice(8, 10))).toEqual(["03", "02"])
      const last = newest.at(-1)!
      expect(await stream.search({ before: `${last.time}|${last.seq}` }, 2)).toHaveLength(1)
      expect(await stream.search({ actor: "usr_b" }, 10)).toHaveLength(1)
      expect(await stream.search({ result: "error", runID: "r", from: "2027-01-02T00:00:00.000Z" }, 10)).toHaveLength(1)

      await stream.advance("push", 5)
      await stream.advance("push", 2)
      expect(await stream.position("push")).toBe(5)
    })

    test("a reader following the numbers sees every record written at the same time", async () => {
      const { stream, audit } = await open()
      const writes = Promise.all(
        Array.from({ length: 40 }, async (_, index) => {
          await stream.append([entry(`k${index}`)])
          await audit.append({
            type: "auth.signed_in",
            actor: null,
            subject: null,
            ip: null,
            userAgent: null,
            outcome: "ok",
            reason: null,
          })
        }),
      )
      const seen = { stream: new Set<number>(), audit: new Set<number>() }
      const pull = async () => {
        const after = (set: Set<number>) => Math.max(0, ...set)
        for (const record of await stream.search({ after: after(seen.stream) }, 7)) seen.stream.add(record.seq)
        for (const record of await audit.since(after(seen.audit), 7)) seen.audit.add(record.seq)
      }
      while (seen.stream.size < 40 || seen.audit.size < 40) await pull()
      await writes
    })
  })
})

test("a receiver stopped for an hour loses nothing, and repeats carry the same numbers", async () => {
  const received: { id: string; seqs: number[] }[] = []
  let status = 503
  let clock = Date.parse("2027-01-01T00:00:00.000Z")
  const receiver = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const body = await request.text()
      const id = request.headers.get("webhook-id")!
      const timestamp = request.headers.get("webhook-timestamp")!
      expect(request.headers.get("webhook-signature")).toBe(
        WebhookSignature.standard("signing-secret", id, timestamp, body),
      )
      received.push({ id, seqs: (JSON.parse(body) as { records: { seq: number }[] }).records.map((item) => item.seq) })
      return new Response(null, { status })
    },
  })
  cleanup.push(() => receiver.stop(true))
  const audit = AuditStore.memory()
  const stream = AuditStreamStore.memory()
  const service = AuditStreamView.create({
    store: stream,
    audit,
    facts: RunFactStore.memory(),
    secrets: () => ["hunter2-secret-value"],
    settings: () =>
      Settings.Info.parse({ auditPush: { url: `http://127.0.0.1:${receiver.port}/audit`, secretName: "AUDIT_KEY" } }),
    resolveSecret: async () => "signing-secret",
    approvedInternalHosts: () => [],
    now: () => clock,
  })
  const record = (reason: string) =>
    audit.append({
      type: "token.created",
      actor: "usr_a",
      subject: "usr_a",
      ip: null,
      userAgent: null,
      outcome: "ok",
      reason,
    })
  await record("first")
  // Down for an hour: a try every minute, each of them failing.
  for (let minute = 0; minute < 60; minute++) {
    await record(`minute ${minute} hunter2-secret-value`)
    await service.tick()
    clock += 60_000
  }
  expect(await stream.position("push")).toBe(0)
  expect(received.length).toBeGreaterThan(5)
  // Backing off, so not every tick tried.
  expect(received.length).toBeLessThan(60)

  status = 200
  const failed = received.length
  clock += 10 * 60_000
  await service.tick()
  const delivered = received.slice(failed).flatMap((batch) => batch.seqs)
  expect(delivered).toEqual(Array.from({ length: 61 }, (_, index) => index + 1))
  expect(received[0]!.seqs.every((seq) => delivered.includes(seq))).toBe(true)
  expect(await stream.position("push")).toBe(61)
  expect(JSON.stringify(await stream.search({ after: 0 }, 100))).not.toContain("hunter2")
})
