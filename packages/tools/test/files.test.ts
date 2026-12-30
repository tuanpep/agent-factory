import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, symlink } from "node:fs/promises"
import path from "node:path"

import { AgentSpec } from "@xone/agent/agent-spec"
import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { Loop } from "@xone/agent/loop"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Permission } from "@xone/agent/permission"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { Files } from "../src/files"
import { Native } from "../src/native"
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
  test("compiled output naming applies to every write and permissions use the saved filename", async () => {
    const uploads = [{ id: "upload", filename: "report.csv", mediaType: "text/plain" }]
    const generated: typeof uploads = []
    const list = async () => [...uploads, ...generated]
    const toolbox = Id.create("toolbox")
    const tools = Native.tools({
      source: Toolbox.NativeSource.parse({ type: "native", tools: ["write_file"] }),
      toolboxID: toolbox,
      toolboxVersion: 1,
      workspaceDir: "",
      artifacts: {
        list,
        async read() {
          return undefined
        },
        async write({ filename, mediaType }) {
          const file = { id: Id.create("artifact"), filename, mediaType: mediaType ?? "text/plain" }
          generated.push(file)
          return file
        },
      },
    })
    const rules = {
      write_file: { "report.csv": "deny", "generated-*": "allow", "generated-denied-*": "deny" },
    } as const
    const compiled = AgentSpec.compile(
      AgentSpecContract.Info.parse({
        id: Id.create("agent"),
        name: "reports",
        description: "Makes reports.",
        prompt: "Write files.",
        tools: [{ toolbox, version: 1 }],
        permission: rules,
        io: {
          output: {
            filenameTemplate: "generated-{name}-{runId}-{index}",
            files: [{ name: "report.csv", mediaType: "text/csv", required: true }],
          },
        },
      }),
      {
        agent: () => undefined,
        item: () => undefined,
        toolbox: () => ({ name: "Files", tools, operations: { write_file: "write_file" } }),
        readFile: async () => "",
      },
      { maxSteps: 6, policy: rules, noRemember: [] },
    )
    if ("errors" in compiled) throw new Error(JSON.stringify(compiled.errors))
    const write = (filename: string) => ({
      name: "write_file",
      arguments: { filename, content: "a", mediaType: "text/csv" },
    })
    const report = write("report.csv")
    const { model } = ScriptedModel.create([
      { calls: [report, report, write("denied.csv"), write("a".repeat(255))] },
      { calls: [report, write("README"), write(".env")] },
      { text: "Done." },
      { calls: [report] },
      { text: "Done again." },
    ])
    const engine = Engine.create({
      model,
      agents: Agent.registry([compiled.agent]),
      store: Store.memory(),
      ruleset: rules,
      permissionTimeoutMs: 500,
      workspaceFiles: list,
    })

    const first = await engine.run({ task: "Make reports" })
    const second = await engine.run({ task: "Make another report" })
    const expected = [
      `generated-report-${first.runID}-1-1.csv`,
      `generated-report-${first.runID}-1-2.csv`,
      `generated-report-${first.runID}-2-1.csv`,
      `generated-README-${first.runID}-2-2`,
      `generated-.env-${first.runID}-2-3`,
      `generated-report-${second.runID}-1-1.csv`,
    ]
    expect(generated.map(({ filename }) => filename)).toEqual(expected)
    expect(uploads[0]?.filename).toBe("report.csv")
    expect(first).toMatchObject({ status: "completed", steps: 3, toolErrors: 2 })
    expect(first.warnings).toBeUndefined()
    expect(second.warnings).toBeUndefined()
    const results = (await engine.store.events(first.runID)).filter((event) => event.type === "tool.finished")
    expect(results[0]).toMatchObject({
      resources: [expected[0]],
      output: JSON.stringify({ id: generated[0]?.id, filename: expected[0] }),
    })
    expect(results[2]).toMatchObject({ approval: "denied", resources: [`generated-denied-${first.runID}-1-3.csv`] })
    expect(results[3]?.output).toContain("255 UTF-8 bytes")
  })

  test("resumed writes keep their original call position and reject edits to the approved filename", async () => {
    const writes: string[] = []
    const events: Event.Input[] = []
    const tools = Tool.registry(
      Files.tools({
        workspaceDir: "",
        artifacts: {
          async list() {
            return []
          },
          async read() {
            return undefined
          },
          async write({ filename }) {
            writes.push(filename)
            return { id: Id.create("artifact"), filename }
          },
        },
      }),
    )
    const permission: Permission.Gate = Permission.create({
      ruleset: { "*": "allow" },
      timeoutMs: 500,
      publish: (_, event) => {
        events.push(event)
        if (event.type !== "permission.asked") return
        permission.reply(
          event.request.id,
          "once",
          undefined,
          undefined,
          event.request.callID === "edit"
            ? { arguments: JSON.stringify({ filename: "other.md", content: "Edited" }) }
            : undefined,
        )
      },
    })
    const modelCall = (id: string) => ({
      id,
      name: "write_file",
      arguments: JSON.stringify({ filename: "report.csv", content: "a" }),
    })
    const runID = Id.create("run")
    await Loop.execute({
      runID,
      agent: "reports",
      task: "Make reports",
      model: ScriptedModel.create([{ text: "Done" }]).model,
      tools,
      permission,
      maxSteps: 5,
      output: { filenameTemplate: "{name}-{runId}-{index}" },
      publish: (event) => {
        events.push(event)
      },
      resume: {
        messages: [
          {
            role: "assistant",
            content: null,
            toolCalls: [modelCall("finished"), modelCall("retry"), modelCall("edit")],
          },
          { role: "tool", callID: "finished", content: "Done" },
        ],
        steps: 1,
        toolCalls: 1,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
        started: [
          { step: 1, callID: "retry" },
          { step: 1, callID: "edit" },
        ],
      },
    })
    expect(writes).toEqual([`report-${runID}-1-2.csv`])
    expect(events.filter((event) => event.type === "permission.asked").map(({ request }) => request.resources)).toEqual(
      [[`report-${runID}-1-2.csv`], [`report-${runID}-1-3.csv`]],
    )
    expect(events.find((event) => event.type === "tool.finished" && event.callID === "edit")).toMatchObject({
      isError: true,
      output: expect.stringContaining("changes the approved generated filename"),
    })
  })

  test.each(["fresh", "resumed"])("guards generated filenames and approval edits on %s writes", async (mode) => {
    const runID = Id.create("run")
    const args = (filename: string, content = "original") => ({ filename, content })
    const writes: ReturnType<typeof args>[] = []
    const events: Event.Input[] = []
    const calls = ["blocked", "private", "edited", "allowed", "invalid"].map((name) => ({
      name: "write_file",
      arguments: args(`${name}.txt`),
    }))
    const tools = Tool.registry(
      Files.tools({
        workspaceDir: "",
        artifacts: {
          async list() {
            return []
          },
          async read() {
            return undefined
          },
          async write({ filename, content }) {
            writes.push({ filename, content })
            return { id: Id.create("artifact"), filename }
          },
        },
      }),
    )
    const publish = (event: Event.Input) => {
      events.push(event)
      if (event.type !== "permission.asked") return
      const filename = event.request.resources[0]!
      const edit = filename.startsWith("generated-edited-")
        ? args(filename, "blocked edit")
        : filename.startsWith("safe-")
          ? args("private.txt", "sensitive edit")
          : undefined
      permission.reply(event.request.id, "once", undefined, undefined, edit && { arguments: JSON.stringify(edit) })
    }
    const permission = Permission.create({
      ruleset: { write_file: "ask" },
      timeoutMs: 500,
      publish: (_, event) => publish(event),
    })
    const toolCalls = calls.map((call, index) => ({
      ...call,
      id: `call_1_${index}`,
      arguments: JSON.stringify(call.arguments),
    }))
    const result = await Loop.execute({
      runID,
      agent: "reports",
      task: "Make reports",
      tools,
      permission,
      publish,
      maxSteps: 5,
      model: ScriptedModel.create([...(mode === "fresh" ? [{ calls }] : []), { text: "Done" }]).model,
      output: { filenameTemplate: "generated-{name}-{runId}-{index}" },
      guards: [
        {
          id: "files",
          stages: ["tool.input"],
          onError: "block",
          check: ({ content }) => {
            if (content.includes("generated-blocked-") || content.includes("blocked edit")) return { action: "block" }
            if (content.includes("generated-private-"))
              return {
                action: "redact",
                content: content.replace("generated-private-", "safe-").replace("sensitive edit", "redacted edit"),
              }
            if (content.includes("generated-invalid-"))
              return { action: "redact", content: content.replace("generated-invalid-", "invalid/") }
            return { action: "allow" }
          },
        },
      ],
      ...(mode === "resumed"
        ? {
            resume: {
              messages: [{ role: "assistant", content: null, toolCalls }],
              steps: 1,
              toolCalls: 0,
              toolErrors: 0,
              usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
              started: toolCalls.map((call) => ({ step: 1, callID: call.id })),
            },
          }
        : {}),
    })
    const redacted = `safe-${runID}-1-2.txt`
    expect(result).toMatchObject({ status: "completed", toolErrors: 3 })
    expect(writes).toEqual([args(redacted, "redacted edit"), args(`generated-allowed-${runID}-1-4.txt`)])
    const asked = events.filter((event) => event.type === "permission.asked").map(({ request }) => request)
    expect(asked.map(({ resources }) => resources)).toEqual([
      [redacted],
      // The edit changed the content, so the edited write is asked about again.
      [redacted],
      [`generated-edited-${runID}-1-3.txt`],
      [`generated-allowed-${runID}-1-4.txt`],
    ])
    expect(JSON.parse(asked[0]!.arguments)).toEqual(args(redacted))
    expect(events.filter((event) => event.type === "guardrail.tripped").map((event) => event.action)).toEqual([
      "block",
      "redact",
      // The same edit sent again on the edited write is redacted again.
      "redact",
      "redact",
      "block",
      "redact",
    ])
  })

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

describe("read_file paging", () => {
  const NOTE = /\n\n\[Characters (\d+)-(\d+) of (\d+)\.(?: Call again with offset (\d+) to read on\.| End of file\.)\]$/

  /** Follows the offsets the tool gives, as a model would, and joins the pages. */
  async function readAll(workspaceDir: string, filename: string, maxOutputChars?: number) {
    const tools = Files.tools({ workspaceDir })
    const pages: string[] = []
    let offset: number | undefined
    do {
      const { output } = await call(tools, "read_file", { filename, offset }, { maxOutputChars })
      expect(output.length).toBeLessThanOrEqual(maxOutputChars ?? 16_000)
      const note = NOTE.exec(output)!
      expect(Number(note[1])).toBe(offset ?? 0)
      pages.push(output.slice(0, note.index))
      offset = note[4] === undefined ? undefined : Number(note[4])
    } while (offset !== undefined)
    return pages
  }

  test("a long file is read to its end with nothing missing or repeated", async () => {
    await using project = await tmpWorkspace()
    const text = Array.from({ length: 3000 }, (_, index) => `line ${index} 😀`).join("\n")
    await Bun.write(`${project.workspaceDir}/long.txt`, text)
    for (const max of [undefined, 500, 501]) {
      const pages = await readAll(project.workspaceDir, "long.txt", max)
      expect(pages.length).toBeGreaterThan(1)
      expect(pages.join("")).toBe(text)
      for (const page of pages) expect(page.isWellFormed()).toBe(true)
    }
  })

  test("one very long line is read to its end", async () => {
    await using project = await tmpWorkspace()
    const text = Array.from({ length: 20_000 }, (_, index) => index).join(",")
    await Bun.write(`${project.workspaceDir}/line.json`, text)
    expect((await readAll(project.workspaceDir, "line.json")).join("")).toBe(text)
  })

  test("a file that fits reads as it is, and an offset past the end says so", async () => {
    await using project = await tmpWorkspace()
    const tools = Files.tools(project)
    const text = "date,item\n2026-10-03,Hotel\n"
    expect((await call(tools, "read_file", { filename: "expenses.csv" })).output).toBe(text)
    expect((await call(tools, "read_file", { filename: "expenses.csv", offset: 0 })).output).toBe(text)
    expect((await call(tools, "read_file", { filename: "expenses.csv", offset: 10 })).output).toBe(
      `2026-10-03,Hotel\n\n\n[Characters 10-${text.length} of ${text.length}. End of file.]`,
    )
    expect((await call(tools, "read_file", { filename: "expenses.csv", offset: 500 })).output).toBe(
      `[End of file: it has ${text.length} characters.]`,
    )
  })
})
