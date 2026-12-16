import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, symlink } from "node:fs/promises"
import path from "node:path"

import { Files } from "../src/files"
import { Notes } from "../src/notes"
import { Time } from "../src/time"
import { Workspace } from "../src/workspace"
import { call, tmpWorkspace } from "./lib/project"

describe("workspace sandbox", () => {
  test("resolve refuses parent paths, absolute paths and the folder itself", async () => {
    await using project = await tmpWorkspace()
    const dir = project.workspaceDir
    expect(() => Workspace.resolve(dir, "../secret.txt")).toThrow("outside the workspace")
    expect(() => Workspace.resolve(dir, "/etc/passwd")).toThrow("outside the workspace")
    expect(() => Workspace.resolve(dir, "a/../../b")).toThrow("outside the workspace")
    expect(() => Workspace.resolve(dir, ".")).toThrow("outside the workspace")
    expect(Workspace.resolve(dir, "report.md")).toEndWith("report.md")
  })

  test.skipIf(process.platform === "win32")("resolve refuses a symbolic link that leaves the workspace", async () => {
    await using project = await tmpWorkspace()
    await using outside = await tmpWorkspace()
    const dir = project.workspaceDir
    await symlink(outside.workspaceDir, path.join(dir, "folder"))
    await symlink(path.join(outside.workspaceDir, "expenses.csv"), path.join(dir, "file.csv"))
    await symlink(path.join(outside.workspaceDir, "new.txt"), path.join(dir, "dangling.txt"))
    for (const name of ["folder", "folder/expenses.csv", "folder/new.txt", "file.csv", "dangling.txt"])
      expect(() => Workspace.resolve(dir, name)).toThrow("outside the workspace")

    const tools = Files.tools(project)
    expect((await call(tools, "read_file", { filename: "file.csv" })).output).toContain("outside the workspace")
    const written = await call(tools, "write_file", { filename: "dangling.txt", content: "x" })
    expect(written.output).toContain("Artifact writes are disabled")
    expect(await Bun.file(path.join(outside.workspaceDir, "new.txt")).exists()).toBe(false)
  })

  test("resolve allows links that stay inside, and new files under them", async () => {
    await using project = await tmpWorkspace()
    const dir = project.workspaceDir
    await mkdir(path.join(dir, "real"))
    await symlink(path.join(dir, "real"), path.join(dir, "alias"), process.platform === "win32" ? "junction" : undefined)
    expect(Workspace.resolve(dir, "alias/new.md")).toBe(path.join(realpathSync(dir), "real", "new.md"))
    expect(Workspace.resolve(dir, "a/b.md")).toBe(path.join(realpathSync(dir), "a", "b.md"))
  })

  test("list shows visible files only, sorted", async () => {
    await using project = await tmpWorkspace()
    await Bun.write(`${project.workspaceDir}/b.md`, "")
    await Bun.write(`${project.workspaceDir}/.hidden`, "")
    expect(await Workspace.list(project.workspaceDir)).toEqual(["b.md", "expenses.csv"])
  })
})

describe("file tools", () => {
  test("the workspace refuses paths outside it", async () => {
    await using project = await tmpWorkspace()
    const tools = Files.tools(project)
    const outcome = await call(tools, "read_file", { filename: "../secret.txt" })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("outside the workspace")
    expect((await call(tools, "write_file", { filename: "/tmp/x", content: "a" })).isError).toBe(true)
  })

  test("a missing file lists what exists", async () => {
    await using project = await tmpWorkspace()
    const outcome = await call(Files.tools(project), "read_file", { filename: "expense.csv" })
    expect(outcome.output).toContain("Files available: expenses.csv")
  })

  test("list_files reports an empty workspace", async () => {
    await using project = await tmpWorkspace()
    await Bun.file(`${project.workspaceDir}/expenses.csv`).delete()
    expect(JSON.parse((await call(Files.tools(project), "list_files", {})).output)).toEqual({
      localInputs: [],
      runArtifacts: [],
    })
  })

  test("disabled artifact writes never create or overwrite local files", async () => {
    await using project = await tmpWorkspace()
    const tools = Files.tools(project)
    for (const filename of ["r.md", "expenses.csv"]) {
      const outcome = await call(tools, "write_file", { filename, content: "# hi" })
      expect(outcome.isError).toBe(true)
      expect(outcome.output).toContain("Artifact writes are disabled")
    }
    expect(await Bun.file(`${project.workspaceDir}/r.md`).exists()).toBe(false)
    expect((await call(tools, "read_file", { filename: "expenses.csv" })).output).toContain("Hotel")
  })

  test("write_file refuses path separators, dot paths and control characters", async () => {
    await using project = await tmpWorkspace()
    for (const filename of [".", "..", "a/b", "a\\b", "a\r\nb", "a\u202eb"]) {
      expect((await call(Files.tools(project), "write_file", { filename, content: "text" })).output).toContain(
        "Use a plain filename",
      )
    }
  })

  test("read_file accepts exactly one selector and keeps its permission resource", async () => {
    await using project = await tmpWorkspace()
    const read = Files.tools(project)[1]!
    expect(read.resources?.(read.input.parse({ filename: "expenses.csv" }))).toEqual(["expenses.csv"])
    expect(read.resources?.(read.input.parse({ filename: null, artifactID: "art_test" }))).toEqual(["art_test"])
    for (const selectors of [{}, { filename: null, artifactID: null }, { filename: "a", artifactID: "b" }]) {
      expect(read.input.safeParse(selectors).success).toBe(false)
    }
  })

  test("write_file accepts exactly 255 UTF-8 filename bytes and rejects 256", async () => {
    await using project = await tmpWorkspace()
    const filename = "界".repeat(85)
    const tools = Files.tools(project)
    expect((await call(tools, "write_file", { filename, content: "x" })).output).toContain("writes are disabled")
    expect((await call(tools, "write_file", { filename: `${filename}a`, content: "x" })).output).toContain(
      "255 UTF-8 bytes",
    )
  })

  test("read_file cuts long files and says so", async () => {
    await using project = await tmpWorkspace()
    await Bun.write(`${project.workspaceDir}/long.txt`, Array.from({ length: 250 }, (_, i) => `l${i}`).join("\n"))
    const outcome = await call(Files.tools(project), "read_file", { filename: "long.txt" })
    expect(outcome.output).toEndWith("[Cut: showing 200 of 250 lines]")
  })

  test("write_file refuses oversized content", async () => {
    await using project = await tmpWorkspace()
    const outcome = await call(Files.tools(project), "write_file", {
      filename: "big.txt",
      content: "x".repeat(100_001),
    })
    expect(outcome.output).toContain("Content is too large")
  })

  test("tools declare readOnly and resources", async () => {
    await using project = await tmpWorkspace()
    const tools = Files.tools(project)
    expect(tools.map((tool) => [tool.name, tool.readOnly ?? false])).toEqual([
      ["list_files", true],
      ["read_file", true],
      ["write_file", false],
    ])
    expect(tools[2]!.resources?.({ filename: "r.md", content: "" })).toEqual(["r.md"])
  })
})

describe("notes", () => {
  test("notes append and read back", async () => {
    await using project = await tmpWorkspace()
    const tools = Notes.tools(project)
    expect((await call(tools, "read_notes", {})).output).toBe("No notes saved yet.")
    await call(tools, "save_note", { text: "Budget is 1,000 USD" })
    await call(tools, "save_note", { text: "Prefers  window\nseats" })
    const text = (await call(tools, "read_notes", {})).output
    expect(text).toContain("Budget is 1,000 USD")
    expect(text).toContain("Prefers window seats")
    expect(text.trim().split("\n")).toHaveLength(2)
  })
})

describe("time", () => {
  test("get_current_time returns iso, local and time zone", async () => {
    const outcome = await call(Time.tools(), "get_current_time", {})
    expect(outcome.isError).toBe(false)
    expect(JSON.parse(outcome.output)).toMatchObject({ iso: expect.any(String), timeZone: expect.any(String) })
  })
})
