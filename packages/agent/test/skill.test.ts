import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Skill } from "../src/skill"
import { Tool } from "../src/tool"

async function tmpDir(files: Record<string, string>) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-skills-"))
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(path.join(directory, name), text)))
  return { directory, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}

const layouts = {
  "csv.md": "---\ndescription: Read CSV files\n---\nRead all rows.",
  "report/SKILL.md": "---\ndescription: Write reports\n---\nUse headings.",
  "notes.txt": "ignored",
  "empty-dir/readme.md": "ignored",
}

test("loads both layouts, sorted by name", async () => {
  await using dir = await tmpDir(layouts)
  const skills = await Skill.load(dir.directory)
  expect(skills.map(({ name, description, body }) => ({ name, description, body }))).toEqual([
    { name: "csv", description: "Read CSV files", body: "Read all rows." },
    { name: "report", description: "Write reports", body: "Use headings." },
  ])
})

test("a missing folder means no skills, and a skill without a description is an error", async () => {
  await using dir = await tmpDir({ "bad.md": "---\n---\nBody" })
  expect(await Skill.load(path.join(dir.directory, "nope"))).toEqual([])
  await expect(Skill.load(dir.directory)).rejects.toThrow("'description' is required")
  await using unknown = await tmpDir({ "bad.md": "---\ndescription: d\ntags: x\n---\nBody" })
  await expect(Skill.load(unknown.directory)).rejects.toThrow("bad.md:3: unknown key 'tags'")
})

test("the same name in both layouts is an error", async () => {
  await using dir = await tmpDir({
    "a.md": "---\ndescription: d\n---\nOne",
    "a/SKILL.md": "---\ndescription: d\n---\nTwo",
  })
  await expect(Skill.load(dir.directory)).rejects.toThrow("already exists")
})

test("catalog lists names and descriptions, and is empty without skills", async () => {
  await using dir = await tmpDir(layouts)
  const text = Skill.catalog(await Skill.load(dir.directory))
  expect(text).toContain("- csv: Read CSV files")
  expect(text).toContain("- report: Write reports")
  expect(text).toContain("read_skill")
  expect(Skill.catalog([])).toBe("")
})

test("read_skill returns the body, is strict and read only, and refuses unknown names", async () => {
  await using dir = await tmpDir(layouts)
  const skills = await Skill.load(dir.directory)
  const tools = Tool.registry([Skill.tool(skills)])
  const [definition] = tools.definitions()
  expect(definition).toMatchObject({ name: "read_skill", strict: true })
  expect(definition?.parameters).toMatchObject({
    required: ["name"],
    additionalProperties: false,
    properties: { name: { enum: ["csv", "report"] } },
  })

  const prepared = tools.prepare("read_skill", '{"name":"report"}')
  if ("error" in prepared) throw new Error(prepared.error)
  expect(prepared.tool.readOnly).toBe(true)
  expect(await tools.execute(prepared, { runID: "r", callID: "c" })).toEqual({
    output: "Use headings.",
    isError: false,
  })
  expect(tools.prepare("read_skill", '{"name":"nope"}')).toHaveProperty("error")
  expect(() => Skill.tool([])).toThrow("at least one")
})
