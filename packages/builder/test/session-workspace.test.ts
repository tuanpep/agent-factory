import { describe, expect, test } from "bun:test"
import { SQL } from "bun"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Migrations } from "@xone/agent/store/migrations"
import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import { Files } from "@xone/tools/files"
import { tmpDatabase } from "../../agent/test/lib/postgres"
import { Artifacts } from "../src/artifacts"
import { ArtifactStore } from "../src/artifact-store"
import { PostgresArtifactStore } from "../src/artifact-store/postgres"
import { FileStore } from "../src/file-store"

const db = process.env.XONE_TEST_DATABASE_URL

function fixture() {
  const sessions = new Map<string, string>()
  const store = ArtifactStore.memory()
  const files = FileStore.memory()
  const service = Artifacts.create({
    store,
    files,
    writes: true,
    sessionOf: (runID) => sessions.get(runID) ?? null,
  })
  return { sessions, store, files, service }
}

let calls = 0
async function call(tools: Tool.Info[], name: string, args: object, runID: string) {
  const registry = Tool.registry(tools)
  const prepared = registry.prepare(name, JSON.stringify(args))
  if ("error" in prepared) throw new Error(prepared.error)
  return registry.execute(prepared, { runID, step: 1, callID: `${name}-${runID}-${++calls}` })
}

describe("session workspace", () => {
  test("file tools share files across runs of one session, shadow local inputs, and isolate sessions", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "xone-session-workspace-"))
    try {
      const f = fixture()
      const sessionA = Id.create("session")
      const sessionB = Id.create("session")
      const [a1, a2, a3, b1] = Array.from({ length: 4 }, () => Id.create("run"))
      if (!a1 || !a2 || !a3 || !b1) throw new Error("Missing generated IDs")
      for (const runID of [a1, a2, a3]) f.sessions.set(runID, sessionA)
      f.sessions.set(b1, sessionB)
      await Bun.write(path.join(directory, "local.txt"), "from disk")
      const tools = Files.tools({ workspaceDir: directory, artifacts: f.service })

      const written = await call(tools, "write_file", { filename: "report.md", content: "# one\n" }, a1)
      expect(written.isError).toBe(false)
      const artifact = JSON.parse(written.output) as { id: string; filename: string }
      expect(artifact.filename).toBe("report.md")

      const read = await call(tools, "read_file", { filename: "report.md", artifactID: null }, a2)
      expect(read).toMatchObject({ isError: false, output: "# one\n" })

      const listed = await call(tools, "list_files", {}, a2)
      expect(JSON.parse(listed.output)).toEqual({
        localInputs: ["local.txt"],
        runArtifacts: [expect.objectContaining({ id: artifact.id, filename: "report.md" })],
      })

      // A local mounted input is readable until a session file shadows it; writes never touch the disk.
      expect((await call(tools, "read_file", { filename: "local.txt", artifactID: null }, a1)).output).toBe("from disk")
      await call(tools, "write_file", { filename: "local.txt", content: "from session" }, a2)
      expect((await call(tools, "read_file", { filename: "local.txt", artifactID: null }, a3)).output).toBe(
        "from session",
      )
      expect(await Bun.file(path.join(directory, "local.txt")).text()).toBe("from disk")

      // The newest version in the session wins and is the only one listed for that name.
      await call(tools, "write_file", { filename: "report.md", content: "# two\n" }, a2)
      expect((await call(tools, "read_file", { filename: "report.md", artifactID: null }, a3)).output).toBe("# two\n")
      const names = (
        JSON.parse((await call(tools, "list_files", {}, a3)).output) as { runArtifacts: { filename: string }[] }
      ).runArtifacts.map((file) => file.filename)
      expect(names).toEqual(["local.txt", "report.md"])

      // Another session sees only its own workspace and the local source.
      const other = await call(tools, "read_file", { filename: "report.md", artifactID: null }, b1)
      expect(other.isError).toBe(true)
      expect(other.output).toContain("not found")
      expect((await call(tools, "read_file", { filename: "local.txt", artifactID: null }, b1)).output).toBe("from disk")
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("session uploads join the workspace and session cleanup removes session files and artifacts", async () => {
    const f = fixture()
    const session = Id.create("session")
    const run1 = Id.create("run")
    const run2 = Id.create("run")
    f.sessions.set(run1, session)
    f.sessions.set(run2, session)
    const directory = await mkdtemp(path.join(tmpdir(), "xone-session-upload-"))
    try {
      const tools = Files.tools({ workspaceDir: directory, artifacts: f.service })
      const uploaded = await f.service.upload(session, { filename: "input.csv", content: "date,item\n" })
      expect((await call(tools, "read_file", { filename: "input.csv", artifactID: null }, run1)).output).toBe(
        "date,item\n",
      )
      const written = await call(tools, "write_file", { filename: "out.md", content: "done" }, run1)
      const artifact = JSON.parse(written.output) as { id: string }
      expect(
        (
          JSON.parse((await call(tools, "list_files", {}, run2)).output) as { runArtifacts: { filename: string }[] }
        ).runArtifacts.map((file) => file.filename),
      ).toEqual(["input.csv", "out.md"])

      await f.service.deleteRuns([run1, run2])
      expect(await f.files.get(`sessions/${session}/${uploaded.id}`)).toBeUndefined()
      expect(await f.files.get(`artifacts/${run1}/${artifact.id}`)).toBeUndefined()
      expect(await f.service.readWorkspace(run2, "input.csv")).toBeUndefined()
      expect(await f.service.readWorkspace(run2, "out.md")).toBeUndefined()
      expect(await f.service.listWorkspace(run2)).toEqual([])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("session uploads expose workspace metadata, raw bytes and extracted text", async () => {
    const f = fixture()
    const session = Id.create("session")
    const runID = Id.create("run")
    f.sessions.set(runID, session)
    const imageBytes = new Uint8Array([137, 80, 78, 71])
    const image = await f.service.upload(session, { filename: "pixel.png", bytes: imageBytes, mediaType: "image/png" })
    const notes = await f.service.upload(session, { filename: "notes.txt", content: "hello" })
    expect(image).toMatchObject({ filename: "pixel.png", mediaType: "image/png", sizeBytes: imageBytes.length })
    expect(await f.service.sessionInfo(session, notes.id)).toMatchObject({ filename: "notes.txt" })
    expect(await f.service.workspaceInfo(runID, image.id)).toMatchObject({ mediaType: "image/png" })
    expect(await f.service.attachment(runID, notes.id)).toMatchObject({
      filename: "notes.txt",
      mediaType: "text/plain; charset=utf-8",
      text: "hello",
    })
    const picture = await f.service.attachment(runID, image.id)
    expect(picture?.mediaType).toBe("image/png")
    expect(picture?.text).toBeUndefined()
    expect([...(picture?.bytes ?? [])]).toEqual([...imageBytes])
  })

  test("deleteSessions removes uploaded files from a session with no artifacts", async () => {
    const f = fixture()
    const session = Id.create("session")
    const uploaded = await f.service.upload(session, { filename: "only.txt", content: "uploaded" })
    expect(await f.store.listSessionFiles(session)).toHaveLength(1)
    expect(await f.files.get(`sessions/${session}/${uploaded.id}`)).toBeDefined()
    await f.service.deleteSessions([session])
    expect(await f.store.listSessionFiles(session)).toEqual([])
    expect(await f.files.get(`sessions/${session}/${uploaded.id}`)).toBeUndefined()
  })

  test.skipIf(!db)(
    "PostgreSQL persists session artifacts and uploaded files and removes them with the session",
    async () => {
      await using database = await tmpDatabase()
      await using sql = new SQL(database.url)
      await Migrations.applyAll(sql, [PostgresArtifactStore.migration])
      const store = PostgresArtifactStore.connect(sql)
      const files = FileStore.memory()
      const sessions = new Map<string, string>([
        ["run_pg_1", "session_pg"],
        ["run_pg_2", "session_pg"],
      ])
      const service = Artifacts.create({
        store,
        files,
        writes: true,
        sessionOf: (runID) => sessions.get(runID) ?? null,
      })
      const saved = await service.write(
        { filename: "a.md", content: "hello" },
        { runID: "run_pg_1", step: 1, callID: "c" },
      )
      const uploaded = await service.upload("session_pg", { filename: "up.txt", content: "uploaded" })
      expect(await service.readWorkspace("run_pg_2", "a.md")).toBe("hello")
      expect(await service.readWorkspace("run_pg_2", "up.txt")).toBe("uploaded")
      await service.deleteRuns(["run_pg_1", "run_pg_2"])
      expect(await store.listSessionArtifacts("session_pg")).toEqual([])
      expect(await store.listSessionFiles("session_pg")).toEqual([])
      expect(await files.get(`artifacts/run_pg_1/${saved.id}`)).toBeUndefined()
      expect(await files.get(`sessions/session_pg/${uploaded.id}`)).toBeUndefined()
    },
  )
})
