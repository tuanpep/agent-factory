import { expect, test } from "bun:test"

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
