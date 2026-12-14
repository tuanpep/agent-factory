import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Instructions } from "../src/instructions"

async function tmpDir(files: Record<string, string>) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-instructions-"))
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(path.join(directory, name), text)))
  return { directory, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}

test("joins the listed files in order as sections and skips missing or empty ones", async () => {
  await using dir = await tmpDir({ "AGENTS.md": "Be brief.\n", "docs/style.md": "Use USD.", "empty.md": "  \n" })
  const text = await Instructions.load({
    directory: dir.directory,
    files: ["AGENTS.md", "missing.md", "empty.md", "docs/style.md"],
  })
  expect(text).toBe("# Instructions from AGENTS.md\n\nBe brief.\n\n# Instructions from docs/style.md\n\nUse USD.")
})

test("reads only what is listed and never searches upward", async () => {
  await using dir = await tmpDir({ "AGENTS.md": "parent", "sub/other.md": "x" })
  const text = await Instructions.load({ directory: path.join(dir.directory, "sub"), files: ["AGENTS.md"] })
  expect(text).toBe("")
  expect(await Instructions.load({ directory: dir.directory, files: [] })).toBe("")
})
