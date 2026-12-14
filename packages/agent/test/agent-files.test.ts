import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { AgentFiles } from "../src/agent/files"

async function tmpDir(files: Record<string, string>) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agents-"))
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(path.join(directory, name), text)))
  return { directory, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}

test("loads a full definition from a markdown file", async () => {
  await using dir = await tmpDir({
    "reviewer.md": [
      "---",
      "# a comment",
      "description: Reviews reports",
      "tools: read_file, list_files",
      "model: fast",
      "maxSteps: 4",
      "mode: all",
      "subagents: helper",
      "permission.write_file: ask",
      "permission.*: allow",
      "---",
      "",
      "Review carefully.",
    ].join("\n"),
    "ignored.txt": "not an agent",
  })
  expect(await AgentFiles.load(dir.directory)).toEqual([
    {
      name: "reviewer",
      description: "Reviews reports",
      prompt: "Review carefully.",
      tools: ["read_file", "list_files"],
      model: "fast",
      maxSteps: 4,
      mode: "all",
      subagents: ["helper"],
      permission: { write_file: "ask", "*": "allow" },
    },
  ])
})

test("defaults: name from the file, all tools, default steps and mode; name key and * override", async () => {
  await using dir = await tmpDir({
    "a.md": "---\ndescription: 'Quoted: yes'\ntools: *\n---\nPrompt",
    "b.md": "---\nname: renamed\ndescription: d\n---\nPrompt",
  })
  const [a, b] = await AgentFiles.load(dir.directory)
  expect(a).toMatchObject({ name: "a", description: "Quoted: yes", tools: "*", maxSteps: 10, mode: "primary" })
  expect(a?.permission).toBeUndefined()
  expect(b?.name).toBe("renamed")
})

test("a missing folder means no agents", async () => {
  await using dir = await tmpDir({})
  expect(await AgentFiles.load(path.join(dir.directory, "nope"))).toEqual([])
})

test("an unknown key is an error naming the file and line", async () => {
  await using dir = await tmpDir({ "x.md": "---\ndescription: d\ntoolz: a\n---\nPrompt" })
  await expect(AgentFiles.load(dir.directory)).rejects.toThrow(`${dir.directory}/x.md:3: unknown key 'toolz'`)
})

test("bad values are errors naming the file", async () => {
  await using dir = await tmpDir({ "x.md": "---\ndescription: d\nmaxSteps: lots\nmode: boss\n---\nPrompt" })
  const error = await AgentFiles.load(dir.directory).catch((cause: Error) => cause.message)
  expect(error).toContain("x.md")
  expect(error).toContain("maxSteps")
  expect(error).toContain("mode")
})

test("a bad permission action is an error", async () => {
  await using dir = await tmpDir({ "x.md": "---\ndescription: d\npermission.write_file: maybe\n---\nPrompt" })
  await expect(AgentFiles.load(dir.directory)).rejects.toThrow("permission")
})

test("description and prompt are required", async () => {
  await using missing = await tmpDir({ "x.md": "---\ntools: *\n---\nPrompt" })
  await expect(AgentFiles.load(missing.directory)).rejects.toThrow("description")
  await using empty = await tmpDir({ "x.md": "---\ndescription: d\n---\n" })
  await expect(AgentFiles.load(empty.directory)).rejects.toThrow("prompt")
})

test("a missing header and a repeated key are errors", async () => {
  await using none = await tmpDir({ "x.md": "Just a prompt" })
  await expect(AgentFiles.load(none.directory)).rejects.toThrow("must start with")
  await using twice = await tmpDir({ "x.md": "---\ndescription: a\ndescription: b\n---\nPrompt" })
  await expect(AgentFiles.load(twice.directory)).rejects.toThrow("already set on line 2")
})
