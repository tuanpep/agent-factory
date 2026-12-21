import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, symlink } from "node:fs/promises"
import path from "node:path"

import { Files } from "../src/files"
import { Notes } from "../src/notes"
import { Time } from "../src/time"
import { Workspace } from "../src/workspace"
import { call, memoryStore, tmpWorkspace } from "./lib/project"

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
    await symlink(
      path.join(dir, "real"),
      path.join(dir, "alias"),
      process.platform === "win32" ? "junction" : undefined,
    )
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

  test("write_file refuses content over the 25 MiB cap", async () => {
    await using project = await tmpWorkspace()
    const outcome = await call(Files.tools(project), "write_file", {
      filename: "big.txt",
      content: "x".repeat(25 * 1024 * 1024 + 1),
    })
    expect(outcome.output).toContain("Content is too large")
  })

  test("write_file forwards base64 encoding and mediaType, and rejects invalid base64", async () => {
    await using project = await tmpWorkspace()
    const writes: unknown[] = []
    const artifacts = {
      list: async () => [],
      read: async () => undefined,
      write: async (input: unknown) => {
        writes.push(input)
        return { id: "art_bin", filename: "pixel.png" }
      },
    }
    const tools = Files.tools({ workspaceDir: project.workspaceDir, artifacts })
    const outcome = await call(tools, "write_file", {
      filename: "pixel.png",
      content: "iVBORw0KGgo=",
      encoding: "base64",
      mediaType: "image/png",
    })
    expect(outcome).toMatchObject({ isError: false, output: '{"id":"art_bin","filename":"pixel.png"}' })
    expect(writes).toEqual([
      { filename: "pixel.png", content: "iVBORw0KGgo=", encoding: "base64", mediaType: "image/png" },
    ])
    const invalid = await call(tools, "write_file", {
      filename: "bad.bin",
      content: "not base64!",
      encoding: "base64",
    })
    expect(invalid.isError).toBe(true)
    expect(invalid.output).toContain("not valid base64")
    expect(
      (await call(tools, "write_file", { filename: "x.png", content: "aGk=", mediaType: "not a type" })).output,
    ).toContain("media type")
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

describe("memory tools", () => {
  const context = {
    userID: "usr_alice",
    agentID: "agt_assistant",
    memory: { scope: "user_agent" as const, shared: { access: "none" as const } },
  }

  test("saves, searches and forgets inside one user and agent namespace", async () => {
    const memory = memoryStore()
    const events: unknown[] = []
    const tools = Notes.tools({ store: memory.store })
    const run = { ...context, publish: (event: unknown) => void events.push(event) }
    expect((await call(tools, "memory_search", {}, run)).output).toBe("No matching memories.")
    await call(tools, "memory_save", { text: "Budget is 1,000 USD" }, run)
    await call(tools, "memory_save", { text: "Prefers  window\nseats" }, run)
    const text = (await call(tools, "memory_search", {}, run)).output
    expect(text).toContain("Budget is 1,000 USD")
    expect(text).toContain("Prefers window seats")
    expect(text.trim().split("\n")).toHaveLength(2)
    expect(memory.entries()).toMatchObject([
      { namespace: "user:usr_alice/agent:agt_assistant", text: "Budget is 1,000 USD" },
      { namespace: "user:usr_alice/agent:agt_assistant", text: "Prefers window seats" },
    ])
    expect(events).toMatchObject([
      { type: "memory.saved", namespace: "user:usr_alice/agent:agt_assistant", text: "Budget is 1,000 USD" },
      { type: "memory.saved", namespace: "user:usr_alice/agent:agt_assistant", text: "Prefers window seats" },
    ])

    expect((await call(tools, "memory_search", {}, { ...run, userID: "usr_bob" })).output).toBe("No matching memories.")
    const id = memory.entries().find((entry) => entry.text === "Prefers window seats")!.id
    expect((await call(tools, "memory_forget", { id }, { ...run, userID: "usr_bob" })).isError).toBe(true)
    expect((await call(tools, "memory_forget", { id }, run)).output).toBe("ok")
    expect((await call(tools, "memory_search", {}, run)).output).not.toContain("Prefers window seats")
    expect(events.at(-1)).toEqual({
      type: "memory.forgotten",
      id,
      namespace: "user:usr_alice/agent:agt_assistant",
    })
  })

  test("updates entries, dedupes saves, invalidates on forget and redacts text", async () => {
    const memory = memoryStore()
    const events: unknown[] = []
    const tools = Notes.tools({ store: memory.store, knownSecrets: ["known-secret-value"] })
    const run = { ...context, publish: (event: unknown) => void events.push(event) }

    const saved = await call(
      tools,
      "memory_save",
      { text: "Prefers  aisle\tseats", kind: "preference", topic: "seat", expiresAt: "2027-01-01T00:00:00.000Z" },
      run,
    )
    expect(saved.output).toBe("ok")
    const [entry] = memory.entries()
    expect(entry).toMatchObject({
      text: "Prefers aisle seats",
      kind: "preference",
      status: "active",
      source: { by: "agent", runID: "run_1", callID: "c1", userID: "usr_alice" },
      revision: 1,
      topic: "seat",
      expiresAt: "2027-01-01T00:00:00.000Z",
    })
    expect(events.at(-1)).toMatchObject({
      type: "memory.saved",
      kind: "preference",
      status: "active",
      text: "Prefers aisle seats",
    })

    await call(tools, "memory_save", { text: "prefers aisle seats" }, run)
    expect(memory.entries()).toHaveLength(1)
    expect(memory.entries()[0]?.revision).toBe(1)

    const updated = await call(
      tools,
      "memory_update",
      { id: entry!.id, text: "Prefers window seats", kind: "instruction", status: "pending", topic: null },
      run,
    )
    expect(updated.output).toBe("ok")
    expect(memory.entries()[0]).toMatchObject({
      id: entry!.id,
      text: "Prefers window seats",
      kind: "instruction",
      status: "pending",
      revision: 2,
    })
    expect(memory.entries()[0]).not.toHaveProperty("topic")
    expect(events.at(-1)).toMatchObject({
      type: "memory.updated",
      id: entry!.id,
      text: "Prefers window seats",
      kind: "instruction",
      status: "pending",
      revision: 2,
    })

    expect((await call(tools, "memory_search", {}, run)).output).toBe("No matching memories.")
    expect((await call(tools, "memory_forget", { id: entry!.id }, run)).output).toBe("ok")
    expect(memory.entries()[0]).toMatchObject({ status: "invalid", revision: 3 })
    expect(events.at(-1)).toEqual({
      type: "memory.forgotten",
      id: entry!.id,
      namespace: "user:usr_alice/agent:agt_assistant",
    })

    await call(tools, "memory_save", { text: "Key is known-secret-value and sk-1234567890abcdefgh" }, run)
    const secretEntry = memory.entries().find((item) => item.text.includes("Key is"))!
    expect(secretEntry.text).not.toContain("known-secret-value")
    expect(secretEntry.text).not.toContain("sk-1234567890abcdefgh")
    expect(secretEntry.text).toContain("***")
    expect(events.at(-1)).toMatchObject({ type: "memory.saved", text: secretEntry.text })
  })

  test("a tainted run saves and updates as pending review until approved", async () => {
    const memory = memoryStore()
    const events: unknown[] = []
    const tools = Notes.tools({ store: memory.store })
    const tainted = { ...context, tainted: true, publish: (event: unknown) => void events.push(event) }

    const saved = await call(tools, "memory_save", { text: "Injected fact" }, tainted)
    expect(saved.output).toContain("pending review")
    expect(memory.entries()).toMatchObject([
      { text: "Injected fact", status: "pending", source: { by: "agent", runID: "run_1", callID: "c1" } },
    ])
    expect(events.at(-1)).toMatchObject({ type: "memory.saved", status: "pending" })
    expect((await call(tools, "memory_search", {}, tainted)).output).toBe("No matching memories.")

    const id = memory.entries()[0]!.id
    const updated = await call(tools, "memory_update", { id, text: "Still injected", status: "active" }, tainted)
    expect(updated.output).toContain("pending review")
    expect(memory.entries()[0]).toMatchObject({ text: "Still injected", status: "pending", revision: 2 })
    expect(events.at(-1)).toMatchObject({ type: "memory.updated", status: "pending", revision: 2 })

    const clean = { ...context, publish: (event: unknown) => void events.push(event) }
    await call(tools, "memory_save", { text: "Trusted fact" }, clean)
    expect(memory.entries().find((entry) => entry.text === "Trusted fact")).toMatchObject({ status: "active" })
  })

  test("reads shared memory with a label, and proposes pending shared entries on read_write", async () => {
    const memory = memoryStore()
    const events: unknown[] = []
    const tools = Notes.tools({ store: memory.store })
    const sharedNS = "agent:agt_assistant"
    const sharedContext = {
      ...context,
      memory: { scope: "user_agent" as const, shared: { access: "read" as const } },
      publish: (event: unknown) => void events.push(event),
    }
    await memory.store.save(sharedNS, "Shared rule", { source: { by: "maintainer", userID: "usr_admin" } })
    await call(tools, "memory_save", { text: "Personal fact" }, context)

    const read = await call(tools, "memory_search", {}, sharedContext)
    expect(read.output).toContain("[shared]")
    expect(read.output).toContain("Shared rule")
    expect(read.output.indexOf("Shared rule")).toBeLessThan(read.output.indexOf("Personal fact"))
    expect((await call(tools, "memory_save", { text: "Nope" }, sharedContext)).isError).toBe(false)
    expect(memory.entries().find((entry) => entry.text === "Nope")?.namespace).toBe(
      "user:usr_alice/agent:agt_assistant",
    )

    const writing = {
      ...context,
      memory: { scope: "user_agent" as const, shared: { access: "read_write" as const } },
      publish: (event: unknown) => void events.push(event),
    }
    const proposed = await call(tools, "memory_save", { text: "Proposed shared rule" }, writing)
    expect(proposed.output).toContain("pending review")
    expect(memory.entries().find((entry) => entry.text === "Proposed shared rule")).toMatchObject({
      namespace: sharedNS,
      status: "pending",
      source: { by: "agent", runID: "run_1", callID: "c1", userID: "usr_alice" },
    })
    expect(events.at(-1)).toMatchObject({ type: "memory.saved", namespace: sharedNS, status: "pending" })
    expect((await call(tools, "memory_search", {}, writing)).output).not.toContain("Proposed shared rule")
    const sharedID = memory.entries().find((entry) => entry.text === "Shared rule")!.id
    expect((await call(tools, "memory_forget", { id: sharedID }, writing)).isError).toBe(true)
  })

  test("reads only, shares across agents and turns off as configured", async () => {
    const memory = memoryStore()
    const tools = Notes.tools({ store: memory.store })
    await call(tools, "memory_save", { text: "Window seats" }, context)
    const shared = {
      ...context,
      agentID: "agt_other",
      memory: { scope: "user" as const, shared: { access: "none" as const } },
    }
    await call(tools, "memory_save", { text: "Shared fact" }, shared)
    expect((await call(tools, "memory_search", { query: "shared" }, shared)).output).toContain("Shared fact")
    expect((await call(tools, "memory_search", { query: "window" }, shared)).output).toBe("No matching memories.")
    expect((await call(tools, "memory_search", { query: "shared" }, context)).output).toBe("No matching memories.")
    expect(memory.entries().map((entry) => entry.namespace)).toContain("user:usr_alice")

    const readOnly = {
      ...context,
      memory: { scope: "user" as const, readOnly: true, shared: { access: "none" as const } },
    }
    expect((await call(tools, "memory_save", { text: "No" }, readOnly)).output).toContain("read-only")
    expect((await call(tools, "memory_forget", { id: memory.entries()[0]!.id }, readOnly)).output).toContain(
      "read-only",
    )
    const off = { ...context, memory: { scope: "none" as const, shared: { access: "none" as const } } }
    expect((await call(tools, "memory_search", {}, off)).output).toContain("turned off")
  })
})

describe("time", () => {
  test("get_current_time returns iso, local and time zone", async () => {
    const outcome = await call(Time.tools(), "get_current_time", {})
    expect(outcome.isError).toBe(false)
    expect(JSON.parse(outcome.output)).toMatchObject({ iso: expect.any(String), timeZone: expect.any(String) })
  })
})
