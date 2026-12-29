export * as AgentPluginFolder from "./agent-plugin-folder"

import { lstat, readdir, realpath } from "node:fs/promises"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"
import type { Manifest } from "@xone/contracts/manifest"

/**
 * Read an Agent Plugins folder and report what it holds, what is invalid and what we skip. Nothing is saved, run or
 * fetched, and nothing is read through a link that leaves the folder. The folder must not change while it is read.
 */
export async function read(folder: string): Promise<AgentPlugin.Result> {
  const root = await realpath(folder).catch(() => undefined)
  const names = root ? await readdir(root).catch(() => undefined) : undefined
  if (!root || !names) return { ok: false, invalid: [{ path: ".", message: "Not a readable folder" }] }
  const reader = open(root)

  const found = names.includes("plugin.json") ? await reader.json("plugin.json") : { error: "The file is missing" }
  if ("error" in found) return { ok: false, invalid: [{ path: "plugin.json", message: found.error }] }
  const plugin = AgentPlugin.parseManifest(found.value)
  if (!plugin.manifest) return { ok: false, invalid: plugin.invalid }

  const mcp = names.includes("mcp.json") ? await readServers(reader) : { servers: [], skipped: [], invalid: [] }
  const hooks = names.includes("hooks.json") ? await readHooks(reader) : { skipped: [], invalid: [] }
  // Last, so large skill files cannot use up the byte budget before the configuration is read.
  const skills = names.includes("skills") ? await readSkills(reader) : { skills: [], invalid: [] }
  return {
    ok: true,
    manifest: plugin.manifest,
    skills: skills.skills,
    servers: mcp.servers,
    invalid: [...plugin.invalid, ...skills.invalid, ...mcp.invalid, ...hooks.invalid],
    skipped: [...mcp.skipped, ...hooks.skipped],
  }
}

type Reader = ReturnType<typeof open>

/** Every look at the package goes through here: links are followed one step at a time and may not leave `root`. */
function open(root: string) {
  const budget = { bytes: AgentPlugin.MAX_PACKAGE_BYTES, entries: AgentPlugin.MAX_ENTRIES }

  const within = (target: string) => {
    const relative = path.relative(root, target)
    // `.git` is not part of a package, and its config can hold credentials.
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
      ? !relative.split(path.sep).some((part) => part.toLowerCase() === ".git")
      : false
  }

  /** The real path behind a package path. Something missing resolves to where it would be. */
  async function resolve(relative: string): Promise<{ real: string } | { error: string }> {
    let real = root
    for (const part of relative.split("/")) {
      if (part === "" || part === ".") continue
      const next = part === ".." ? path.dirname(real) : path.join(real, part)
      const info = await lstat(next).catch(() => undefined)
      const target = info?.isSymbolicLink() ? await realpath(next).catch(() => undefined) : next
      if (target === undefined) return { error: "The link cannot be resolved" }
      if (!within(target)) return { error: "The path leaves the package" }
      real = target
    }
    return { real }
  }

  async function bytes(relative: string, limit: number) {
    const found = await resolve(relative)
    if ("error" in found) return found
    const info = await lstat(found.real).catch(() => undefined)
    if (!info?.isFile()) return { error: "Not a regular file" }
    if (info.size > limit) return { error: `The file is larger than ${limit} bytes` }
    if (info.size > budget.bytes) return { error: `The package is larger than ${AgentPlugin.MAX_PACKAGE_BYTES} bytes` }
    budget.bytes -= info.size
    const content = await Bun.file(found.real)
      .bytes()
      .catch(() => undefined)
    return content ? { content } : { error: "The file cannot be read" }
  }

  async function text(relative: string) {
    const found = await bytes(relative, AgentPlugin.MAX_DOCUMENT_BYTES)
    if ("error" in found) return found
    try {
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(found.content) }
    } catch {
      return { error: "The file is not UTF-8" }
    }
  }

  async function json(relative: string): Promise<{ value: unknown } | { error: string }> {
    const found = await text(relative)
    if ("error" in found) return found
    try {
      return { value: JSON.parse(found.text) as unknown }
    } catch {
      return { error: "The file is not valid JSON" }
    }
  }

  /** The sorted names in a folder, or why it cannot be listed. */
  async function list(relative: string) {
    const found = await resolve(relative)
    if ("error" in found) return found
    const names = await readdir(found.real).catch(() => undefined)
    if (!names) return { error: "Not a folder" }
    budget.entries -= names.length
    if (budget.entries < 0) return { error: `The package has more than ${AgentPlugin.MAX_ENTRIES} files and folders` }
    return { real: found.real, names: names.toSorted() }
  }

  return { resolve, bytes, text, json, list }
}

async function readSkills(reader: Reader) {
  const skills: Manifest.Skill[] = []
  const invalid: AgentPlugin.Issue[] = []
  const folders = await reader.list("skills")
  if ("error" in folders) return { skills, invalid: [{ path: "skills", message: folders.error }] }
  for (const name of folders.names) {
    const skill = await readSkill(reader, name)
    if (skill.skill) skills.push(skill.skill)
    invalid.push(...skill.invalid)
  }
  return { skills, invalid }
}

/** Only `skills/<name>/SKILL.md` makes a skill; anything deeper is one of its attached files. */
async function readSkill(
  reader: Reader,
  name: string,
): Promise<{ skill?: Manifest.Skill; invalid: AgentPlugin.Issue[] }> {
  const folder = `skills/${name}`
  const fail = (at: string, message: string) => ({ invalid: [{ path: at, message }] })
  const resolved = await reader.resolve(folder)
  if ("error" in resolved) return fail(folder, resolved.error)
  // A file directly under `skills/` is not a skill and not an error.
  if (!(await lstat(resolved.real).catch(() => undefined))?.isDirectory()) return { invalid: [] }
  const listed = await reader.list(folder)
  if ("error" in listed) return fail(folder, listed.error)
  if (!listed.names.includes("SKILL.md")) return { invalid: [] }

  const markdown = await reader.text(`${folder}/SKILL.md`)
  if ("error" in markdown) return fail(`${folder}/SKILL.md`, markdown.error)
  const match = /^---\r?\n(?:([\s\S]*?)\r?\n)??---(?:\r?\n|$)/.exec(markdown.text)
  if (!match) return fail(`${folder}/SKILL.md`, "Start with YAML frontmatter between --- lines")
  const front = yaml(match[1] ?? "")
  if (front === undefined) return fail(`${folder}/SKILL.md`, "The frontmatter is not valid YAML")

  const attached = await attachedFiles(reader, folder, "", new Set())
  if ("error" in attached) return fail(attached.path, attached.error)
  return AgentPlugin.parseSkill(name, front, markdown.text.slice(match[0].length), attached.files)
}

/** Every file under a skill folder but its `SKILL.md`. One that cannot be read fails the skill. */
async function attachedFiles(
  reader: Reader,
  folder: string,
  prefix: string,
  above: Set<string>,
): Promise<{ files: Manifest.SkillFile[] } | { path: string; error: string }> {
  const at = prefix ? `${folder}/${prefix.slice(0, -1)}` : folder
  const listed = await reader.list(at)
  if ("error" in listed) return { path: at, error: listed.error }
  if (above.has(listed.real)) return { path: at, error: "The link leads back to a folder above it" }
  const inside = new Set([...above, listed.real])
  const files: Manifest.SkillFile[] = []
  for (const name of listed.names) {
    if (name.toLowerCase() === ".git" || (!prefix && name === "SKILL.md")) continue
    const relative = `${folder}/${prefix}${name}`
    const resolved = await reader.resolve(relative)
    if ("error" in resolved) return { path: relative, error: resolved.error }
    if ((await lstat(resolved.real).catch(() => undefined))?.isDirectory()) {
      const nested = await attachedFiles(reader, folder, `${prefix}${name}/`, inside)
      if ("error" in nested) return nested
      files.push(...nested.files)
      continue
    }
    const found = await reader.bytes(relative, AgentPlugin.MAX_PACKAGE_BYTES)
    if ("error" in found) return { path: relative, error: found.error }
    files.push({ name: `${prefix}${name}`, content: Buffer.from(found.content).toString("base64") })
  }
  return { files }
}

async function readServers(reader: Reader) {
  const servers: AgentPlugin.Server[] = []
  const skipped: AgentPlugin.Skipped[] = []
  const found = await reader.json("mcp.json")
  if ("error" in found) return { servers, skipped, invalid: [{ path: "mcp.json", message: found.error }] }
  const mcp = AgentPlugin.parseMcp(found.value)
  const invalid = [...mcp.invalid]
  for (const [name, value] of mcp.entries) {
    const entry = AgentPlugin.parseServer(name, value)
    if ("invalid" in entry) {
      invalid.push(...entry.invalid)
      continue
    }
    const escapes = await Promise.all(entry.paths.map((named) => reader.resolve(named)))
    const escape = escapes.find((result) => "error" in result)
    if (escape) invalid.push({ path: `mcp.json#mcpServers.${name}`, message: escape.error })
    else if ("server" in entry) servers.push(entry.server)
    else skipped.push(entry.skipped)
  }
  return { servers, skipped, invalid }
}

async function readHooks(reader: Reader) {
  const found = await reader.json("hooks.json")
  return "error" in found
    ? { skipped: [], invalid: [{ path: "hooks.json", message: found.error }] }
    : AgentPlugin.parseHooks(found.value)
}

function yaml(text: string): unknown {
  try {
    return Bun.YAML.parse(text) ?? {}
  } catch {
    return undefined
  }
}
