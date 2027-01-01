import { expect, test } from "bun:test"
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { ManifestExport } from "@xone/builder/manifest-export"

import { Formats } from "../src/formats"

const markdown = "---\nname: pdf-tools\ndescription: Works with PDFs.\nmetadata:\n  author: Ada\n---\nBody.\n"

async function temporary() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-skill-folder-"))
  return { directory, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}

/** The zip writer does not check names, so it can make the archives a hostile server might send. */
const zip = (...names: string[]) =>
  ManifestExport.encodeSkill({
    name: "pdf-tools",
    description: "Works with PDFs.",
    metadata: { category: "common" },
    body: "Body.\n",
    files: names.map((name) => ({ name, content: Buffer.from(name).toString("base64") })),
  }).content

test("reads a folder with subfolders and writes the same tree back", async () => {
  await using tmp = await temporary()
  const source = path.join(tmp.directory, "pdf-tools")
  await mkdir(path.join(source, "scripts/lib"), { recursive: true })
  await Bun.write(path.join(source, "SKILL.md"), markdown)
  await Bun.write(path.join(source, "scripts/lib/a.py"), "print(1)\n")
  await Bun.write(path.join(source, "readme.txt"), "Read me\n")

  const parsed = await Formats.parseFile("skill", "pdf-tools", tmp.directory)
  if (!parsed.ok || parsed.parsed.kind !== "skill") throw new Error(JSON.stringify(parsed))
  expect(parsed.parsed.manifest.metadata).toEqual({ category: "common" })
  expect(parsed.parsed.manifest.files.map((file) => file.name)).toEqual(["readme.txt", "scripts/lib/a.py"])

  const exported = ManifestExport.encodeSkill(parsed.parsed.manifest).content
  expect(Formats.decode("skill", exported)).toMatchObject({
    ok: true,
    parsed: { manifest: { files: parsed.parsed.manifest.files } },
  })
  await Formats.writeSkillFolder(exported, "copy", tmp.directory)
  expect(await readFile(path.join(tmp.directory, "copy/scripts/lib/a.py"), "utf8")).toBe("print(1)\n")
})

test("refuses metadata that is not a string", async () => {
  await using tmp = await temporary()
  await Bun.write(path.join(tmp.directory, "SKILL.md"), markdown.replace("author: Ada", "author: 3"))
  expect(await Formats.parseFile("skill", "SKILL.md", tmp.directory)).toMatchObject({
    ok: false,
    errors: [{ path: ["metadata", "author"] }],
  })
})

test.each(["../evil.txt", "a/../../evil.txt", "/tmp/evil.txt", "..\\evil.txt", "C:/evil.txt", "a/./b"])(
  "writes nothing for a zip that holds %j",
  async (name) => {
    await using tmp = await temporary()
    await expect(Formats.writeSkillFolder(zip("ok.txt", name), "out", tmp.directory)).rejects.toThrow("Attached file")
    expect(await readdir(tmp.directory)).toEqual([])
  },
)

test.each([["file"], ["folder"], ["nested file"]])(
  "refuses a symbolic link to a %s in a skill folder",
  async (kind) => {
    await using tmp = await temporary()
    const source = path.join(tmp.directory, "skill")
    const outside = path.join(tmp.directory, "outside")
    await mkdir(path.join(source, "scripts"), { recursive: true })
    await mkdir(outside)
    await Bun.write(path.join(outside, "secret.txt"), "secret")
    await Bun.write(path.join(source, "SKILL.md"), markdown)
    const link = kind === "nested file" ? "scripts/secret.txt" : "link"
    await symlink(kind === "folder" ? outside : path.join(outside, "secret.txt"), path.join(source, link))
    await expect(Formats.parseFile("skill", "skill", tmp.directory)).rejects.toThrow(
      `Skill file '${link}' is a symbolic link`,
    )
  },
)

test("refuses a symbolic link as SKILL.md", async () => {
  await using tmp = await temporary()
  await mkdir(path.join(tmp.directory, "skill"))
  await Bun.write(path.join(tmp.directory, "real.md"), markdown)
  await symlink(path.join(tmp.directory, "real.md"), path.join(tmp.directory, "skill/SKILL.md"))
  await expect(Formats.parseFile("skill", "skill", tmp.directory)).rejects.toThrow("is a symbolic link")
})

test("does not write through a link already in the target", async () => {
  await using tmp = await temporary()
  await mkdir(path.join(tmp.directory, "outside"))
  await mkdir(path.join(tmp.directory, "out"))
  await symlink(path.join(tmp.directory, "outside"), path.join(tmp.directory, "out/scripts"))
  await expect(Formats.writeSkillFolder(zip("ok.txt", "scripts/run.sh"), "out", tmp.directory)).rejects.toThrow(
    "'scripts' is a symbolic link",
  )
  expect(await readdir(path.join(tmp.directory, "outside"))).toEqual([])
  expect(await lstat(path.join(tmp.directory, "out/SKILL.md")).catch(() => undefined)).toBeUndefined()
})

test("leaves out Git data when the skill folder is its own repository", async () => {
  await using tmp = await temporary()
  await Bun.write(path.join(tmp.directory, "skill/SKILL.md"), markdown)
  await Bun.write(path.join(tmp.directory, "skill/.git/config"), "url = https://token@example.com/skill\n")
  await Bun.write(path.join(tmp.directory, "skill/vendor/.git"), "gitdir: ../../.git/modules/vendor\n")
  await Bun.write(path.join(tmp.directory, "skill/vendor/a.md"), "A\n")
  const parsed = await Formats.parseFile("skill", "skill", tmp.directory)
  if (!parsed.ok || parsed.parsed.kind !== "skill") throw new Error(JSON.stringify(parsed))
  expect(parsed.parsed.manifest.files.map((file) => file.name)).toEqual(["vendor/a.md"])
})
