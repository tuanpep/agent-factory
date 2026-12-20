export * as Formats from "./formats"

import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { inflateRawSync } from "node:zlib"

import { Manifest } from "@xone/contracts/manifest"

import { Errors } from "./errors"

export const KINDS = ["skill", "prompt", "policy", "agent"] as const
export type Kind = (typeof KINDS)[number]

export interface FieldError {
  path: (string | number)[]
  message: string
}

export type Parsed =
  | { kind: "skill"; manifest: Manifest.Skill }
  | { kind: "prompt"; manifest: Manifest.Prompt }
  | { kind: "policy"; manifest: Manifest.Policy }
  | { kind: "agent"; manifest: Manifest.AgentInfo }

export type Result = { ok: true; parsed: Parsed } | { ok: false; errors: FieldError[] }

export interface SkillFolder {
  markdown: string
  files: { name: string; content: Uint8Array }[]
}

/** Read one local manifest: a skill folder/zip/SKILL.md, a prompt Markdown file, or a policy/agent YAML/JSON file. */
export async function parseFile(kind: Kind, file: string, cwd = process.cwd()): Promise<Result> {
  const resolved = path.resolve(cwd, file)
  if (kind === "skill") return parseSkillPath(resolved, file)
  const text = await readText(resolved, file)
  if (path.extname(resolved).toLowerCase() === ".json") return parseJson(kind, text, file)
  if (kind === "prompt") return parseFrontmatter("prompt", text, file, [])
  return parseStructured(kind, text, file)
}

/** Decode a manifest file the server exported: a skill zip, prompt Markdown, or policy/agent YAML. */
export function decode(kind: Kind, content: Uint8Array, file = "manifest"): Result {
  if (kind === "skill") {
    if (isZip(content)) {
      const folder = unpackSkill(content)
      const files = folder.files.map((entry) => ({
        name: entry.name,
        content: Buffer.from(entry.content).toString("base64"),
      }))
      return parseFrontmatter("skill", folder.markdown, file, files)
    }
    return parseFrontmatter("skill", new TextDecoder().decode(content), file, [])
  }
  const text = new TextDecoder().decode(content)
  if (kind === "prompt") return parseFrontmatter("prompt", text, file, [])
  return parseStructured(kind, text, file)
}

/** The manifest without round-trip metadata (and optionally lock) so diffs compare content only. */
export function diffView(kind: Kind, manifest: Parsed["manifest"], options: { lock?: boolean } = {}): unknown {
  const copy = structuredClone(manifest) as Record<string, unknown>
  if (kind === "skill" || kind === "prompt") {
    const metadata = copy.metadata as Record<string, unknown>
    delete metadata.version
    delete metadata["xone-id"]
    if (kind === "skill" && Array.isArray(copy.files))
      copy.files = (copy.files as Manifest.SkillFile[]).toSorted((a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
      )
  } else {
    delete copy.version
    delete copy["xone-id"]
    if (kind === "agent" && !options.lock) delete copy.lock
  }
  return copy
}

export function isZip(content: Uint8Array) {
  return content.length >= 4 && content[0] === 0x50 && content[1] === 0x4b && content[2] === 0x03 && content[3] === 0x04
}

/** Unpack the `<name>/SKILL.md` plus attached files zip the server exports. */
export function unpackSkill(content: Uint8Array): SkillFolder {
  const entries = readZip(content)
  const keys = [...entries.keys()].filter((key) => !key.endsWith("/")).toSorted()
  const skillKey = keys.find((key) => key === "SKILL.md" || /^[^/]+\/SKILL\.md$/.test(key))
  if (!skillKey) throw new Errors.Cli("The skill zip has no SKILL.md at its root or inside its folder")
  const prefix = skillKey.includes("/") ? skillKey.slice(0, skillKey.indexOf("/") + 1) : ""
  const files: SkillFolder["files"] = []
  for (const key of keys) {
    if (key === skillKey) continue
    if (!key.startsWith(prefix)) throw new Errors.Cli(`'${key}' is not beside SKILL.md in the skill folder`)
    const name = key.slice(prefix.length)
    if (!name || name.includes("/")) throw new Errors.Cli(`Attached file '${key}' must sit flat beside SKILL.md`)
    files.push({ name, content: entries.get(key)! })
  }
  return { markdown: new TextDecoder().decode(entries.get(skillKey)!), files }
}

/** Write an exported skill zip as a folder with SKILL.md and its attached files beside it. */
export async function writeSkillFolder(content: Uint8Array, target: string, cwd = process.cwd()) {
  const folder = unpackSkill(content)
  const directory = path.resolve(cwd, target)
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, "SKILL.md"), folder.markdown)
  await Promise.all(folder.files.map((file) => writeFile(path.join(directory, file.name), file.content)))
}

async function parseSkillPath(resolved: string, label: string): Promise<Result> {
  const info = await stat(resolved).catch((cause: unknown) => {
    throw new Errors.Cli(`Cannot read skill '${label}': ${message(cause)}`)
  })
  if (info.isDirectory()) {
    const entries = await readdir(resolved, { withFileTypes: true })
    const skill = entries.find((entry) => entry.name === "SKILL.md")
    if (!skill)
      return { ok: false, errors: [{ path: ["SKILL.md"], message: "The skill folder needs a SKILL.md file" }] }
    const markdown = await readText(path.join(resolved, "SKILL.md"), path.join(label, "SKILL.md"))
    const files: Manifest.SkillFile[] = []
    for (const entry of entries.toSorted((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "SKILL.md") continue
      if (!entry.isFile())
        return {
          ok: false,
          errors: [{ path: ["files", entry.name], message: "Attached files sit flat beside SKILL.md" }],
        }
      const bytes = await readFile(path.join(resolved, entry.name)).catch((cause: unknown) => {
        throw new Errors.Cli(`Cannot read skill file '${entry.name}': ${message(cause)}`)
      })
      files.push({ name: entry.name, content: Buffer.from(bytes).toString("base64") })
    }
    return parseFrontmatter("skill", markdown, path.join(label, "SKILL.md"), files)
  }
  const content = await readFile(resolved).catch((cause: unknown) => {
    throw new Errors.Cli(`Cannot read skill '${label}': ${message(cause)}`)
  })
  if (isZip(new Uint8Array(content))) {
    const folder = unpackSkill(new Uint8Array(content))
    const files = folder.files.map((entry) => ({
      name: entry.name,
      content: Buffer.from(entry.content).toString("base64"),
    }))
    return parseFrontmatter("skill", folder.markdown, label, files)
  }
  if (path.extname(resolved).toLowerCase() === ".json")
    return parseJson("skill", new TextDecoder().decode(content), label)
  return parseFrontmatter("skill", new TextDecoder().decode(content), label, [])
}

async function readText(resolved: string, label: string) {
  return readFile(resolved, "utf8").catch((cause: unknown) => {
    throw new Errors.Cli(`Cannot read manifest '${label}': ${message(cause)}`)
  })
}

function parseJson(kind: Kind, text: string, file: string): Result {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (cause) {
    throw new Errors.Cli(`Cannot parse '${file}' as JSON: ${message(cause)}`)
  }
  return checkSchema(kind, value)
}

function parseStructured(kind: "policy" | "agent", text: string, file: string): Result {
  let value: unknown
  if (path.extname(file).toLowerCase() === ".json") {
    try {
      value = JSON.parse(text)
    } catch (cause) {
      throw new Errors.Cli(`Cannot parse '${file}' as JSON: ${message(cause)}`)
    }
  } else {
    try {
      value = Bun.YAML.parse(text)
    } catch (cause) {
      throw new Errors.Cli(`Cannot parse '${file}' as YAML: ${message(cause)}`)
    }
  }
  return checkSchema(kind, value)
}

function parseFrontmatter(kind: "skill" | "prompt", text: string, file: string, files: Manifest.SkillFile[]): Result {
  const { front, body } = splitFrontmatter(text, file)
  if (front.metadata !== null && typeof front.metadata === "object" && !Array.isArray(front.metadata)) {
    const allowed = new Set(["version", "category", "xone-id"])
    const unknown = Object.keys(front.metadata as Record<string, unknown>).filter((key) => !allowed.has(key))
    if (unknown.length)
      return {
        ok: false,
        errors: unknown.map((key) => ({ path: ["metadata", key], message: `Unrecognized key: "${key}"` })),
      }
  }
  return kind === "skill" ? checkSchema("skill", { ...front, body, files }) : checkSchema("prompt", { ...front, body })
}

function splitFrontmatter(text: string, file: string) {
  const start = /^---\r?\n/.exec(text)
  if (!start) throw new Errors.Cli(`'${file}' needs YAML frontmatter starting with ---`)
  const rest = text.slice(start[0].length)
  let cursor = 0
  while (true) {
    const newline = rest.indexOf("\n", cursor)
    const end = newline === -1 ? rest.length : newline
    const line = rest.slice(cursor, end).replace(/\r$/, "")
    if (line === "---") {
      const frontText = rest.slice(0, cursor)
      const body = rest.slice(newline === -1 ? rest.length : newline + 1)
      return { front: parseYamlMapping(frontText, file), body }
    }
    if (newline === -1) break
    cursor = newline + 1
  }
  throw new Errors.Cli(`'${file}' is missing the closing --- of its frontmatter`)
}

function parseYamlMapping(text: string, file: string) {
  let parsed: unknown
  try {
    parsed = Bun.YAML.parse(text)
  } catch (cause) {
    throw new Errors.Cli(`Cannot parse frontmatter in '${file}' as YAML: ${message(cause)}`)
  }
  if (parsed === null || parsed === undefined) return {}
  if (typeof parsed !== "object" || Array.isArray(parsed))
    throw new Errors.Cli(`The frontmatter in '${file}' must be a mapping`)
  return parsed as Record<string, unknown>
}

function checkSchema(kind: Kind, value: unknown): Result {
  if (kind === "skill") {
    const parsed = Manifest.Skill.safeParse(value)
    return parsed.success
      ? { ok: true, parsed: { kind: "skill", manifest: parsed.data } }
      : { ok: false, errors: issues(parsed.error.issues) }
  }
  if (kind === "prompt") {
    const parsed = Manifest.Prompt.safeParse(value)
    return parsed.success
      ? { ok: true, parsed: { kind: "prompt", manifest: parsed.data } }
      : { ok: false, errors: issues(parsed.error.issues) }
  }
  if (kind === "policy") {
    const parsed = Manifest.Policy.safeParse(value)
    return parsed.success
      ? { ok: true, parsed: { kind: "policy", manifest: parsed.data } }
      : { ok: false, errors: issues(parsed.error.issues) }
  }
  const parsed = Manifest.AgentInfo.safeParse(value)
  return parsed.success
    ? { ok: true, parsed: { kind: "agent", manifest: parsed.data } }
    : { ok: false, errors: issues(parsed.error.issues) }
}

interface Issue {
  code: string
  path: readonly PropertyKey[]
  message: string
  keys?: string[]
}

function issues(issues: readonly Issue[], prefix: (string | number)[] = []): FieldError[] {
  return issues.flatMap((issue) => {
    const at = [...prefix, ...issue.path.map((part) => (typeof part === "number" ? part : String(part)))]
    if (issue.code === "unrecognized_keys" && issue.keys)
      return issue.keys.map((key) => ({ path: [...at, key], message: `Unrecognized key: "${key}"` }))
    return [{ path: at, message: issue.message }]
  })
}

function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 22 - 0xffff); index--) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new Errors.Cli("The skill file is not a valid zip archive")
  const count = view.getUint16(end + 10, true)
  const directoryOffset = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const entries = new Map<string, Uint8Array>()
  let cursor = directoryOffset
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50)
      throw new Errors.Cli("The skill zip has an invalid central directory")
    const method = view.getUint16(cursor + 10, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    cursor += 46 + nameLength + extraLength + commentLength
    if (name.endsWith("/")) continue
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50)
      throw new Errors.Cli(`The skill zip entry '${name}' has an invalid header`)
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize)
    if (method === 0) entries.set(name, compressed.slice())
    else if (method === 8) entries.set(name, new Uint8Array(inflateRawSync(compressed)))
    else throw new Errors.Cli(`The skill zip entry '${name}' uses an unsupported compression method ${method}`)
  }
  return entries
}

function message(cause: unknown) {
  return cause instanceof globalThis.Error ? cause.message : String(cause)
}
