import { expect, test } from "bun:test"

import { PermissionPolicy } from "../src/permission/policy"
import { SkillTool } from "../src/tool/skill"

const context = { runID: "r", callID: "c", step: 1 }
const long = "x".repeat(SkillTool.PAGE_CHARS + 10)
const tool = SkillTool.create([
  {
    name: "travel-policy",
    description: "Fare rules",
    body: "Check the cap.",
    files: [{ name: "policy.pdf", chars: long.length, read: async () => long }],
  },
  { name: "empty", description: "", body: "", files: [] },
])

test("without a file it returns the instructions and lists the files", async () => {
  expect(await tool.execute({ name: "travel-policy" }, context)).toBe(
    `Check the cap.\n\nFiles, read with \`file\`:\n- policy.pdf (${long.length} characters)`,
  )
  expect(await tool.execute({ name: "empty", file: null, offset: null }, context)).toBe(
    "This skill has no instructions.",
  )
})

test("reads a file a page at a time and says where to go on", async () => {
  const first = await tool.execute({ name: "travel-policy", file: "policy.pdf", offset: null }, context)
  expect(first).toEndWith(
    `[Characters 0-${SkillTool.PAGE_CHARS} of ${long.length}. Call again with offset ${SkillTool.PAGE_CHARS} to read on.]`,
  )
  const rest = await tool.execute({ name: "travel-policy", file: "policy.pdf", offset: SkillTool.PAGE_CHARS }, context)
  expect(rest).toBe(
    `${"x".repeat(10)}\n\n[Characters ${SkillTool.PAGE_CHARS}-${long.length} of ${long.length}. End of file.]`,
  )
})

test("an unknown file names the ones there are", async () => {
  await expect(tool.execute({ name: "travel-policy", file: "nope.pdf" }, context)).rejects.toThrow(
    "Skill 'travel-policy' has no file 'nope.pdf'. Its files: policy.pdf.",
  )
})

test("the prompt lists skills with their files", () => {
  expect(
    SkillTool.prompt([
      { name: "t", description: "d", body: "", files: [{ name: "a.docx", chars: 1, read: async () => "" }] },
    ]),
  ).toBe("Skills you can load with the `skill` tool:\n- t: d (files: a.docx)")
})

test("labels skill instructions and files untrusted", () => {
  expect(tool.trust).toBe("untrusted")
})

test("a nested file is read by its path, and a file without text says so", async () => {
  const nested = SkillTool.create([
    {
      name: "pdf",
      description: "d",
      body: "Body.",
      files: [
        { name: "scripts/fill.py", chars: 8, read: async () => "print(1)" },
        { name: "assets/logo.png", chars: 0, read: async () => "" },
      ],
    },
  ])
  expect(await nested.execute({ name: "pdf" }, context)).toBe(
    "Body.\n\nFiles, read with `file`:\n- scripts/fill.py (8 characters)\n- assets/logo.png (no readable text)",
  )
  expect(await nested.execute({ name: "pdf", file: "scripts/fill.py" }, context)).toStartWith("print(1)\n")
  expect(await nested.execute({ name: "pdf", file: "assets/logo.png" }, context)).toBe(
    "Skill file 'assets/logo.png' has no readable text.",
  )
  expect(nested.resources!({ name: "pdf", file: "scripts/fill.py" })).toEqual(["pdf/scripts/fill.py"])
})

test("a * in a resource pattern also covers folders", () => {
  expect(PermissionPolicy.matches("pdf/*", "pdf/scripts/a/fill.py")).toBe(true)
  expect(PermissionPolicy.matches("pdf/scripts/*", "pdf/scripts/a/fill.py")).toBe(true)
  expect(PermissionPolicy.matches("pdf/*.py", "pdf/scripts/fill.py")).toBe(true)
  expect(PermissionPolicy.matches("pdf/*", "pdf-other/a")).toBe(false)
})
