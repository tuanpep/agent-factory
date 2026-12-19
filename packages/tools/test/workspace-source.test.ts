import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Files } from "../src/files"
import { Workspace } from "../src/workspace"
import { call } from "./lib/project"

describe("optional read-only workspace source", () => {
  test("a missing, absent or empty source has no local inputs instead of failing", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "xone-source-"))
    try {
      const missing = path.join(parent, "not-mounted")
      expect(await Workspace.list(missing)).toEqual([])
      expect(await Workspace.list(undefined)).toEqual([])
      expect(await Workspace.list("")).toEqual([])
      for (const workspaceDir of [missing, ""]) {
        const tools = Files.tools({ workspaceDir })
        expect(JSON.parse((await call(tools, "list_files", {})).output)).toEqual({
          localInputs: [],
          runArtifacts: [],
        })
        const outcome = await call(tools, "read_file", { filename: "missing.txt" })
        expect(outcome.isError).toBe(true)
        expect(outcome.output).toContain("Files available: none")
      }
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })

  test("the source is read-only and session files shadow it only in the artifact store", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "xone-source-"))
    try {
      await Bun.write(path.join(parent, "notes.txt"), "mounted")
      const written = new Map<string, string>()
      const artifacts = {
        list: async () => [] as { id: string; filename: string }[],
        read: async () => undefined,
        write: async (input: { filename: string; content: string }) => {
          written.set(input.filename, input.content)
          return { id: "art_test", filename: input.filename }
        },
        listWorkspace: async () => [...written].map(([filename], index) => ({ id: `art_${index}`, filename })),
        readWorkspace: async (_runID: string, filename: string) => written.get(filename),
      }
      const tools = Files.tools({ workspaceDir: parent, artifacts })
      expect((await call(tools, "read_file", { filename: "notes.txt" })).output).toBe("mounted")
      await call(tools, "write_file", { filename: "notes.txt", content: "session" })
      expect((await call(tools, "read_file", { filename: "notes.txt" })).output).toBe("session")
      expect(await Bun.file(path.join(parent, "notes.txt")).text()).toBe("mounted")
    } finally {
      await rm(parent, { recursive: true, force: true })
    }
  })
})
