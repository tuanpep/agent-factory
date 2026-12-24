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

  test("writes decode base64 with a media type and version files per session and filename", async () => {
    const sessions = new Map<string, string>()
    const store = ArtifactStore.memory()
    const files = FileStore.memory()
    const service = Artifacts.create({
      store,
      files,
      writes: true,
      sessionOf: (runID) => sessions.get(runID) ?? null,
    })
    const session = Id.create("session")
    const [run1, run2] = [Id.create("run"), Id.create("run")]
    sessions.set(run1, session)
    sessions.set(run2, session)
    const binary = await service.write(
      {
        filename: "pixel.png",
        content: "iVBORw0KGgo=",
        encoding: "base64",
        mediaType: "image/png",
      },
      { runID: run1, step: 1, callID: "c1" },
    )
    const [first] = await service.list(run1)
    expect(first).toMatchObject({
      id: binary.id,
      filename: "pixel.png",
      mediaType: "image/png",
      sizeBytes: 8,
      version: 1,
    })
    expect([...new Uint8Array(await (await service.download(run1, binary.id))!.blob.arrayBuffer())]).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ])

    const v2 = await service.write(
      { filename: "report.md", content: "# one\n" },
      { runID: run1, step: 1, callID: "c2" },
    )
    const v3 = await service.write(
      { filename: "report.md", content: "# two\n" },
      { runID: run2, step: 1, callID: "c3" },
    )
    const upload = await service.upload(session, { filename: "report.md", content: "# three\n" })
    const run1Files = await service.list(run1)
    expect(run1Files.find((item) => item.id === v2.id)?.version).toBe(1)
    const [uploadedInfo] = await store.listSessionFiles(session)
    expect(uploadedInfo?.version).toBe(3)
    expect(uploadedInfo?.id).toBe(upload.id)
    expect((await service.list(run2)).find((item) => item.id === v3.id)?.version).toBe(2)
    expect(await service.lookup(binary.id)).toMatchObject({ runID: run1, info: { filename: "pixel.png" } })
    expect(await service.downloadVersion(run2, v3.id, 1)).toMatchObject({ info: { id: v2.id } })
    expect(await (await service.downloadVersion(run2, v3.id, 3))!.blob.text()).toBe("# three\n")
    expect(await service.downloadVersion(run2, v3.id, 9)).toBeUndefined()
  })

  test("retention removes old ready artifacts and session files while keeping recent ones", async () => {
    const clock = { ms: Date.now() - 2 * 24 * 60 * 60 * 1000 }
    const store = ArtifactStore.memory(() => clock.ms)
    const files = FileStore.memory()
    const session = Id.create("session")
    const service = Artifacts.create({
      store,
      files,
      writes: true,
      retentionDays: 1,
      sessionOf: () => session,
    })
    const old = await service.write(
      { filename: "old.txt", content: "old" },
      { runID: Id.create("run"), step: 1, callID: "old" },
    )
    const oldUpload = await service.upload(session, { filename: "old-upload.txt", content: "old upload" })
    clock.ms = Date.now()
    const recent = await service.write(
      { filename: "recent.txt", content: "recent" },
      { runID: Id.create("run"), step: 1, callID: "recent" },
    )
    await service.sweep()
    expect(await store.locate(old.id)).toBeUndefined()
    expect(await store.listSessionFiles(session)).toEqual([])
    expect((await store.locate(recent.id))?.artifact.filename).toBe("recent.txt")
    expect(await files.get(`artifacts/${(await store.locate(recent.id))!.runID}/${recent.id}`)).toBeDefined()
    expect(await files.get(`sessions/${session}/${oldUpload.id}`)).toBeUndefined()
  })

  test("sweep rotates past a full batch of failed session deletions", async () => {
    const store = ArtifactStore.memory(() => 1000)
    const files = FileStore.memory()
    const session = Id.create("session")
    const service = Artifacts.create({ store, files, writes: true })
    for (let i = 0; i < ArtifactStore.BATCH; i++) {
      await service.upload(session, { filename: `${i}.txt`, content: "old" })
    }
    const newer = await service.upload(session, { filename: "new.txt", content: "new" })
    const key = `sessions/${session}/${newer.id}`
    const cleanup = Artifacts.create({
      store,
      writes: true,
      files: {
        ...files,
        async remove(keys) {
          if (keys.some((item) => item !== key)) throw new Error("unavailable")
          await files.remove(keys)
        },
      },
    })
    await cleanup.deleteSessions([session])
    await cleanup.sweep()
    await cleanup.sweep()
    expect(await files.get(key)).toBeUndefined()
  })

  test("sweep retries failed session cleanup without retention and keeps live files", async () => {
    const store = ArtifactStore.memory()
    const files = FileStore.memory()
    const [deletedSession, liveSession] = [Id.create("session"), Id.create("session")]
    let fail = true
    const service = Artifacts.create({
      store,
      writes: true,
      files: {
        ...files,
        async remove(keys) {
          if (fail) {
            fail = false
            throw new Error("temporary object storage failure")
          }
          await files.remove(keys)
        },
      },
    })
    const input = { filename: "notes.txt", content: "notes" }
    const deleted = await service.upload(deletedSession, input)
    const live = await service.upload(liveSession, input)
    const deletedKey = `sessions/${deletedSession}/${deleted.id}`
    const liveKey = `sessions/${liveSession}/${live.id}`

    await service.deleteSessions([deletedSession])
    expect(await files.get(deletedKey)).toBeDefined()

    const restarted = Artifacts.create({ store, files, writes: true })
    await restarted.sweep()
    expect(await files.get(deletedKey)).toBeUndefined()
    expect(await restarted.sessionInfo(deletedSession, deleted.id)).toBeUndefined()
    expect(await restarted.sessionInfo(liveSession, live.id)).toEqual(live)
    expect(await (await files.get(liveKey))?.text()).toBe(input.content)
  })

  test("signed links verify artifact id, signature and expiry", async () => {
    const f = fixture(ArtifactStore.memory(), FileStore.memory())
    const service = Artifacts.create({ ...f, writes: true, linkSecret: "test-link-secret" })
    const saved = await service.write(f.input, f.context)
    const now = Date.parse("2026-01-01T00:00:00.000Z")
    const { token, expiresAt } = service.link(saved.id, 60, now)
    expect(expiresAt).toBe("2026-01-01T00:01:00.000Z")
    expect(service.verifyLink(saved.id, token, now + 59_000)).toBe(true)
    expect(service.verifyLink(saved.id, token, now + 61_000)).toBe(false)
    expect(service.verifyLink("art_other", token, now)).toBe(false)
    expect(service.verifyLink(saved.id, `${token}x`, now)).toBe(false)
    expect(service.verifyLink(saved.id, "not-a-token", now)).toBe(false)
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

  test.skipIf(!db)("PostgreSQL versions run artifacts and session files together and lists expired rows", async () => {
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const store = PostgresArtifactStore.connect(sql)
    const sessionID = "session_versions"
    const deadline = Date.now() + 60_000
    const reserve = (id: string, runID: string, step: number) => ({
      id,
      runID,
      sessionID,
      step,
      callID: `${id}_call`,
      filename: "report.md",
      mediaType: "text/markdown",
      sizeBytes: 1,
      digest: `digest_${id}`,
    })
    const first = await store.reserve(reserve("art_v1", "run_v1", 1), deadline)
    expect(first.version).toBe(1)
    expect(await store.ready("run_v1", first.id, deadline)).toBe(true)
    const second = await store.reserve(reserve("art_v2", "run_v2", 1), deadline)
    expect(second.version).toBe(2)
    expect(await store.ready("run_v2", second.id, deadline)).toBe(true)
    const upload = await store.saveSessionFile({
      id: "art_v3",
      sessionID,
      filename: "report.md",
      mediaType: "text/markdown",
      sizeBytes: 1,
      digest: "digest_upload",
    })
    expect(upload.version).toBe(3)
    expect(await store.locate("art_v2")).toMatchObject({
      runID: "run_v2",
      artifact: { id: "art_v2", version: 2 },
    })
    const found = await store.expired(Date.now() + 60_000)
    expect(found.artifacts.map((scope) => scope.id).sort()).toEqual(["art_v1", "art_v2"])
    expect(found.sessionFiles).toEqual([{ sessionID, id: "art_v3" }])
  })

  test.skipIf(!db)("PostgreSQL assigns unique versions to concurrent writes and uploads", async () => {
    await using database = await tmpDatabase()
    await using sql = new SQL(database.url)
    await using other = new SQL(database.url)
    await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
    const stores = [PostgresArtifactStore.connect(sql), PostgresArtifactStore.connect(other)]
    const sessionID = "session_concurrent"
    const deadline = Date.now() + 60_000
    const reserve = (index: number) => {
      const id = `art_concurrent_${index}`
      return stores[index % stores.length]!.reserve(
        {
          id,
          runID: `run_concurrent_${index}`,
          sessionID,
          step: 1,
          callID: `${id}_call`,
          filename: "report.md",
          mediaType: "text/markdown",
          sizeBytes: 1,
          digest: `digest_${id}`,
        },
        deadline,
      )
    }
    const upload = (index: number) =>
      stores[index % stores.length]!.saveSessionFile({
        id: `art_concurrent_upload_${index}`,
        sessionID,
        filename: "report.md",
        mediaType: "text/markdown",
        sizeBytes: 1,
        digest: `digest_upload_${index}`,
      })
    const results = await Promise.all([
      ...Array.from({ length: 8 }, (_, index) => reserve(index)),
      ...Array.from({ length: 8 }, (_, index) => upload(index)),
    ])
    expect(results.map((item) => item.version).sort((a, b) => a - b)).toEqual(
      Array.from({ length: results.length }, (_, index) => index + 1),
    )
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
