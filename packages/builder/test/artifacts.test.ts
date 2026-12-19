import { describe, expect, test } from "bun:test"
import { SQL } from "bun"

import { Migrations } from "@xone/agent/store/migrations"
import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import { Files } from "@xone/tools/files"
import { tmpDatabase } from "../../agent/test/lib/postgres"
import { Artifacts } from "../src/artifacts"
import { ArtifactStore } from "../src/artifact-store"
import { PostgresArtifactStore } from "../src/artifact-store/postgres"
import { FileStore } from "../src/file-store"
import { S3FileStore } from "../src/file-store/s3"

const db = process.env.XONE_TEST_DATABASE_URL
const endpoint = process.env.XONE_TEST_S3_ENDPOINT
const bucket = process.env.XONE_TEST_S3_BUCKET
const accessKeyId = process.env.XONE_TEST_S3_ACCESS_KEY
const secretAccessKey = process.env.XONE_TEST_S3_SECRET_KEY
const real =
  db && endpoint && bucket && accessKeyId && secretAccessKey
    ? { db, s3: { endpoint, bucket, accessKeyId, secretAccessKey } }
    : undefined

function fixture(store: ArtifactStore.Store, files: FileStore.Store) {
  const runID = Id.create("run")
  const context = { runID, step: 1, callID: "c" }
  const input = { filename: "résumé (draft).md", content: "# résultat\r\n" }
  return { store, files, runID, context, input }
}

async function lifecycle({ store, files, runID, context, input }: ReturnType<typeof fixture>) {
  const service = Artifacts.create({ store, files, writes: true })
  const saved = await service.write(input, context)
  expect(await service.write(input, context)).toEqual(saved)
  await expect(service.write({ ...input, content: "new" }, context)).rejects.toThrow("different artifact")
  const second = await service.write(input, { ...context, step: 2 })
  expect(saved.id).not.toBe(second.id)
  expect((await service.list(runID)).map(({ id }) => id).sort()).toEqual([saved.id, second.id].sort())
  expect(await service.download("run_other", saved.id)).toBeUndefined()
  return { saved, second }
}

describe("artifacts", () => {
  test("memory lifecycle, rollback and missing bytes", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    const { saved } = await lifecycle(f)
    const rollback = Artifacts.create({ ...f, writes: false })
    await expect(rollback.write(f.input, { ...f.context, step: 3 })).rejects.toThrow("disabled")
    expect(await rollback.read(f.runID, saved.id)).toBe(f.input.content)
    const found = await rollback.search({ q: "DRAFT" })
    expect(found.total).toBe(2)
    expect(found.items.map((item) => item.runID)).toEqual([f.runID, f.runID])
    expect((await rollback.search({ q: "missing" })).items).toEqual([])
    expect((await rollback.search({ limit: 1, offset: 1 })).total).toBe(2)
    expect((await rollback.search({ since: 0 })).total).toBe(2)
    expect((await rollback.search({ since: Date.now() + 60_000 })).items).toEqual([])
    expect((await rollback.search({ runIDs: [f.runID] })).total).toBe(2)
    expect((await rollback.search({ runIDs: [] })).total).toBe(0)
    expect((await rollback.search({ runIDs: ["run_other"] })).items).toEqual([])
    await f.files.remove([`artifacts/${f.runID}/${saved.id}`])
    await expect(rollback.download(f.runID, saved.id)).rejects.toThrow("bytes are unavailable")
  })

  test("tombstone hides ready, pending and abandoned rows and remove deletes the index", async () => {
    const clock = { ms: Date.now() }
    const store = ArtifactStore.memory(() => clock.ms)
    const runID = Id.create("run")
    const reservation = (step: number, id: string, name = runID) => ({
      id,
      runID: name,
      step,
      callID: `call_${step}`,
      filename: `f${step}.md`,
      mediaType: "text/plain; charset=utf-8",
      sizeBytes: 1,
      digest: `digest_${step}`,
    })
    const deadline = clock.ms + 10_000
    const ready = await store.reserve(reservation(1, "art_ready"), deadline)
    expect(await store.ready(runID, ready.id, deadline)).toBe(true)
    await store.reserve(reservation(2, "art_pending"), deadline)
    await store.reserve(reservation(3, "art_abandoned"), clock.ms - 1)
    expect(await store.abandon(0)).toEqual([{ runID, id: "art_abandoned", ageMs: expect.any(Number) }])
    const other = Id.create("run")
    await store.reserve(reservation(1, "art_other", other), deadline)
    expect((await store.list(runID)).map((item) => item.id)).toEqual(["art_ready"])

    const scopes = await store.tombstone([runID])
    expect(scopes.map((scope) => scope.id).sort()).toEqual(["art_abandoned", "art_pending", "art_ready"])
    expect(await store.list(runID)).toEqual([])
    expect(await store.get(runID, ready.id)).toBeUndefined()
    expect(await store.ready(runID, "art_pending", deadline)).toBe(false)
    expect((await store.search({})).items).toEqual([])
    await store.remove(scopes)
    expect((await store.due(0)).filter((scope) => scope.runID === runID)).toEqual([])
    expect(await store.get(other, "art_other")).toBeUndefined()
  })

  test("deleteRuns tombstones every state and removes bytes and index rows", async () => {
    const clock = { ms: Date.now() }
    const f = fixture(
      ArtifactStore.memory(() => clock.ms),
      FileStore.memory(),
    )
    const service = Artifacts.create({ ...f, writes: true })
    const saved = await service.write(f.input, f.context)
    const deadline = Date.now() + 60_000
    const pending = await f.store.reserve(
      {
        id: "art_cleanup_pending",
        runID: f.runID,
        step: 5,
        callID: "pending",
        filename: "p.txt",
        mediaType: "text/plain",
        sizeBytes: 1,
        digest: "p",
      },
      deadline,
    )
    const abandoned = await f.store.reserve(
      {
        id: "art_cleanup_abandoned",
        runID: f.runID,
        step: 6,
        callID: "abandoned",
        filename: "a.txt",
        mediaType: "text/plain",
        sizeBytes: 1,
        digest: "a",
      },
      clock.ms - 1,
    )
    await f.store.abandon(0)
    for (const id of [saved.id, pending.id, abandoned.id])
      await f.files.put(`artifacts/${f.runID}/${id}`, "x", "text/plain")

    await service.deleteRuns([f.runID])
    expect(await service.list(f.runID)).toEqual([])
    expect((await service.search({})).total).toBe(0)
    expect(await service.download(f.runID, saved.id)).toBeUndefined()
    for (const id of [saved.id, pending.id, abandoned.id])
      expect(await f.files.get(`artifacts/${f.runID}/${id}`)).toBeUndefined()
    expect(await f.store.get(f.runID, saved.id)).toBeUndefined()
    expect(await f.store.due(0)).toEqual([])
  })

  test("artifact writes follow a live settings provider without restart", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    let allowed = false
    const service = Artifacts.create({ ...f, writes: () => allowed })
    await expect(service.write(f.input, f.context)).rejects.toThrow("disabled")
    allowed = true
    const saved = await service.write(f.input, f.context)
    expect(saved.filename).toBe(f.input.filename)
    allowed = false
    await expect(service.write({ ...f.input, content: "new" }, { ...f.context, step: 2 })).rejects.toThrow("disabled")
  })

  test.skipIf(!real)("PostgreSQL and private MinIO retain exact bytes across a new connection", async () => {
    if (!real) throw new Error("Missing fixture config")
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const f = fixture(PostgresArtifactStore.connect(sql), S3FileStore.open(real.s3))
    const { saved, second } = await lifecycle(f)
    await using reopened = new SQL(database.url)
    const rollback = Artifacts.create({
      store: PostgresArtifactStore.connect(reopened),
      files: S3FileStore.open(real.s3),
      writes: false,
    })
    expect(await rollback.read(f.runID, saved.id)).toBe(f.input.content)
    expect(await rollback.list(f.runID)).toHaveLength(2)
    await f.files.remove([saved, second].map(({ id }) => `artifacts/${f.runID}/${id}`))
    await expect(rollback.download(f.runID, saved.id)).rejects.toThrow("bytes are unavailable")
  })

  test.skipIf(!db)("PostgreSQL refuses late finalization and persists cleanup eligibility", async () => {
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const store = PostgresArtifactStore.connect(sql)
    const input = {
      id: "art_deadline",
      runID: "run_deadline",
      step: 1,
      callID: "same",
      filename: "x",
      mediaType: "text/plain",
      digest: "digest",
      sizeBytes: 1,
    }
    const expiresAt = Date.now() + 1_000
    const row = await store.reserve(input, expiresAt)
    expect(row).toMatchObject({ status: "pending", writable: true })
    const [stored] = await sql`SELECT write_deadline FROM run_artifact WHERE id = ${input.id}`
    expect(stored.write_deadline).toEqual(new Date(expiresAt))
    expect(await store.ready(input.runID, input.id, Date.now() - 1000)).toBe(false)
    // Move only the isolated fixture's database clock boundary, without delaying the suite.
    await sql`UPDATE run_artifact SET write_deadline = clock_timestamp() - interval '1 second' WHERE id = ${input.id}`
    expect(await store.ready(input.runID, input.id, expiresAt)).toBe(false)
    expect(await store.abandon(60_000)).toEqual([])
    expect(await store.list(input.runID)).toEqual([])
    expect(await store.abandon(0)).toEqual([{ runID: input.runID, id: input.id, ageMs: expect.any(Number) }])
    expect(await store.due(60_000)).toEqual([{ runID: input.runID, id: input.id }])
    await using reopened = new SQL(database.url)
    const afterRestart = PostgresArtifactStore.connect(reopened)
    expect(await afterRestart.due(60_000)).toEqual([])
    await sql`UPDATE run_artifact SET recheck_at = clock_timestamp() - interval '1 second' WHERE id = ${input.id}`
    expect(await afterRestart.due(60_000)).toEqual([{ runID: input.runID, id: input.id }])
    expect(await afterRestart.ready(input.runID, input.id, expiresAt)).toBe(false)

    const delayed = await store.reserve({ ...input, id: "art_delayed", step: 2 }, Date.now() - 1000)
    expect(delayed).toMatchObject({ status: "pending", writable: false })
    expect(await store.ready(input.runID, delayed.id, expiresAt)).toBe(false)
  })

  test.skipIf(!db)("PostgreSQL tombstones and removes ready, pending and abandoned rows", async () => {
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const store = PostgresArtifactStore.connect(sql)
    const runID = "run_cleanup_store"
    const reservation = (step: number, id: string) => ({
      id,
      runID,
      step,
      callID: `call_${step}`,
      filename: `f${step}.md`,
      mediaType: "text/plain",
      sizeBytes: 1,
      digest: `digest_${step}`,
    })
    const deadline = Date.now() + 60_000
    const ready = await store.reserve(reservation(1, "art_store_ready"), deadline)
    expect(await store.ready(runID, ready.id, deadline)).toBe(true)
    await store.reserve(reservation(2, "art_store_pending"), deadline)
    await store.reserve(reservation(3, "art_store_abandoned"), deadline)
    await sql`UPDATE run_artifact SET status = 'abandoned' WHERE id = 'art_store_abandoned'`
    const scopes = await store.tombstone([runID])
    expect(scopes.map((scope) => scope.id).sort()).toEqual([
      "art_store_abandoned",
      "art_store_pending",
      "art_store_ready",
    ])
    const rows: { status: string }[] = await sql`SELECT status FROM run_artifact WHERE run_id = ${runID} ORDER BY id`
    expect(rows.map((row) => row.status)).toEqual(["abandoned", "abandoned", "abandoned"])
    expect(await store.list(runID)).toEqual([])
    await store.remove(scopes)
    expect(await sql`SELECT id FROM run_artifact WHERE run_id = ${runID}`).toEqual([])
  })

  for (const late of ["before cleanup", "after cleanup"]) {
    test(`interrupted upload lands ${late} and remains invisible`, async () => {
      const now = { ms: Date.now() }
      const f = fixture(
        ArtifactStore.memory(() => now.ms),
        FileStore.memory(),
      )
      const pending = Promise.withResolvers<string>()
      const release = Promise.withResolvers<void>()
      const uploaded = Promise.withResolvers<void>()
      const service = Artifacts.create({
        ...f,
        writes: true,
        writeMs: 1000,
        graceMs: 10,
        recheckMs: 10,
        files: {
          ...f.files,
          async put(key, bytes, type) {
            pending.resolve(key)
            await release.promise
            await f.files.put(key, bytes, type)
            uploaded.resolve()
          },
        },
      })
      const controller = new AbortController()
      const outcome = service.write(f.input, { ...f.context, signal: controller.signal })
      const key = await pending.promise
      controller.abort()
      await expect(outcome).rejects.toThrow("cancelled")
      expect(await service.list(f.runID)).toEqual([])
      now.ms = Date.now() + 1010
      if (late === "before cleanup") {
        release.resolve()
        await uploaded.promise
      }
      await service.sweep()
      expect(await f.files.get(key)).toBeUndefined()
      if (late === "after cleanup") {
        release.resolve()
        await uploaded.promise
        expect(await f.files.get(key)).toBeDefined()
      }
      const restarted = Artifacts.create({ ...f, writes: true, recheckMs: 10 })
      now.ms += 10
      await restarted.sweep()
      expect(await f.files.get(key)).toBeUndefined()
      expect(await restarted.list(f.runID)).toEqual([])
      await expect(restarted.write(f.input, f.context)).rejects.toThrow("expired")
    })
  }

  test("database failure before reservation never starts an upload", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    let uploads = 0
    const service = Artifacts.create({
      ...f,
      writes: true,
      store: {
        ...f.store,
        reserve: async () => {
          throw new Error("database offline")
        },
      },
      files: {
        ...f.files,
        put: async () => {
          uploads++
        },
      },
    })
    await expect(service.write(f.input, f.context)).rejects.toThrow("index storage is unavailable")
    expect(uploads).toBe(0)
  })

  test("upload failure and failure after upload leave no ready metadata", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    const s3Failure = Artifacts.create({
      ...f,
      writes: true,
      files: {
        ...f.files,
        put: async () => {
          throw new Error("offline")
        },
      },
    })
    await expect(s3Failure.write(f.input, f.context)).rejects.toThrow("object storage is unavailable")
    const dbFailure = Artifacts.create({
      ...f,
      writes: true,
      store: {
        ...f.store,
        ready: async () => {
          throw new Error("offline")
        },
      },
    })
    await expect(dbFailure.write(f.input, f.context)).rejects.toThrow("publication could not be confirmed")
    expect(await dbFailure.list(f.runID)).toEqual([])
  })

  test("a failed finalization response does not delete a committed ready object or upload again", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    let uploads = 0
    const service = Artifacts.create({
      ...f,
      writes: true,
      store: {
        ...f.store,
        async ready(...args) {
          await f.store.ready(...args)
          throw new Error("lost commit response")
        },
      },
      files: {
        ...f.files,
        async put(...args) {
          uploads++
          await f.files.put(...args)
        },
      },
    })
    const saved = await service.write(f.input, f.context)
    expect(uploads).toBe(1)
    expect(await service.read(f.runID, saved.id)).toBe(f.input.content)
  })

  test("a ready commit acknowledged after the write deadline still reports success", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    const committed = Promise.withResolvers<void>()
    const ack = Promise.withResolvers<void>()
    const deadline = Promise.withResolvers<void>()
    const service = Artifacts.create({
      ...f,
      writes: true,
      writeMs: 300,
      store: {
        ...f.store,
        async ready(...args) {
          const result = await f.store.ready(...args)
          args[3]?.addEventListener("abort", () => deadline.resolve(), { once: true })
          committed.resolve()
          await ack.promise
          return result
        },
      },
    })
    const result = service.write(f.input, f.context)
    const settled = result.then(
      () => true,
      () => true,
    )
    await committed.promise
    await deadline.promise
    expect(await Promise.race([settled, Promise.resolve(false)])).toBe(false)
    expect(await service.list(f.runID)).toHaveLength(1)
    ack.resolve()
    const saved = await result
    expect(await service.read(f.runID, saved.id)).toBe(f.input.content)
  })

  test("a stalled sweep releases the in-process guard and the next sweep removes an abandoned object", async () => {
    const clock = { ms: Date.now() }
    const f = fixture(
      ArtifactStore.memory(() => clock.ms),
      FileStore.memory(),
    )
    const row = await f.store.reserve(
      {
        id: "art_cleanup",
        runID: f.runID,
        step: 1,
        callID: "c",
        filename: "x",
        mediaType: "text/plain",
        sizeBytes: 1,
        digest: "x",
      },
      clock.ms - 1,
    )
    const key = `artifacts/${f.runID}/${row.id}`
    await f.files.put(key, "x", "text/plain")
    const stuck = Promise.withResolvers<Awaited<ReturnType<typeof f.store.due>>>()
    let sweeps = 0
    const service = Artifacts.create({
      ...f,
      writes: false,
      graceMs: 0,
      sweepMs: 25,
      store: {
        ...f.store,
        due: (interval) => (++sweeps === 1 ? stuck.promise : f.store.due(interval)),
      },
    })
    await service.sweep()
    expect(await f.files.get(key)).toBeDefined()
    await service.sweep()
    expect(await f.files.get(key)).toBeUndefined()
    expect(sweeps).toBe(2)
    stuck.resolve([])
  })

  test("a cancelled artifact read returns while metadata is pending and never starts object I/O", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    const writer = Artifacts.create({ ...f, writes: true })
    const saved = await writer.write(f.input, f.context)
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof f.store.get>>>()
    const started = Promise.withResolvers<void>()
    const resumed = Promise.withResolvers<void>()
    let reads = 0
    const reader = Artifacts.create({
      ...f,
      writes: false,
      store: {
        ...f.store,
        get: () => {
          started.resolve()
          return pending.promise.then((value) => {
            resumed.resolve()
            return value
          })
        },
      },
      files: {
        ...f.files,
        get: (key) => {
          reads++
          return f.files.get(key)
        },
      },
    })
    const abort = new AbortController()
    const tools = Tool.registry(Files.tools({ workspaceDir: ".", artifacts: reader }))
    const prepared = tools.prepare("read_file", JSON.stringify({ filename: null, artifactID: saved.id }))
    if ("error" in prepared) throw new Error(prepared.error)
    const result = tools.execute(prepared, { ...f.context, signal: abort.signal })
    await started.promise
    abort.abort()
    expect(await result).toEqual({ isError: true, output: "Error: Artifact read was cancelled." })
    pending.resolve(await f.store.get(f.runID, saved.id))
    await resumed.promise
    await Bun.sleep(0)
    expect(reads).toBe(0)
  })

  test.skipIf(!db)("PostgreSQL abandon and due release table-lock waits and recover on the next sweep", async () => {
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await using locker = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const store = PostgresArtifactStore.connect(sql)
    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const lock = locker.begin(async (tx) => {
      await tx`LOCK TABLE run_artifact IN ACCESS EXCLUSIVE MODE`
      locked.resolve()
      await release.promise
    })
    try {
      await locked.promise
      const blocked = await Promise.allSettled([store.abandon(0), store.due(0)])
      expect(blocked).toEqual([
        { status: "rejected", reason: expect.objectContaining({ errno: "55P03" }) },
        { status: "rejected", reason: expect.objectContaining({ errno: "55P03" }) },
      ])
    } finally {
      release.resolve()
      await lock
    }
    expect(await store.abandon(0)).toEqual([])
    expect(await store.due(0)).toEqual([])
  })
})
