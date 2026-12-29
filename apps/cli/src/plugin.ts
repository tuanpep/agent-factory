export * as Plugin from "./plugin"

import { lstat, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"
import { Manifest } from "@xone/contracts/manifest"

import { Errors } from "./errors"

/** What the server reads at the root of a package. Nothing else in the folder is opened or sent. */
const ROOT_FILES = ["plugin.json", "mcp.json", "hooks.json"]

/**
 * The files of an Agent Plugin folder as an upload. Links are refused, never followed, and `.git` is left out: its config
 * can hold credentials. The limits are checked from file sizes, before the content is read.
 */
export async function read(folder: string, cwd: string): Promise<AgentPlugin.Upload> {
  const root = path.resolve(cwd, folder)
  if (!(await stat(root).catch(() => undefined))?.isDirectory())
    throw new Errors.Cli(`'${folder}' is not a readable folder`)
  const files: AgentPlugin.Upload["files"] = []
  const budget = { bytes: AgentPlugin.MAX_PACKAGE_BYTES, entries: AgentPlugin.MAX_ENTRIES }

  const add = async (name: string): Promise<void> => {
    const file = path.join(root, name)
    const info = await lstat(file)
    if (info.isSymbolicLink()) throw new Errors.Cli(`Plugin file '${name}' is a symbolic link; copy the file instead`)
    if (info.isDirectory()) {
      const names = (await readdir(file)).filter((entry) => entry.toLowerCase() !== ".git").toSorted()
      budget.entries -= names.length
      if (budget.entries < 0)
        throw new Errors.Cli(`The plugin has more than ${AgentPlugin.MAX_ENTRIES} files and folders`)
      // One at a time, so the limits stop the reading. A file directly under `skills/` is not part of a skill.
      for (const entry of names) {
        if (name === "skills" && (await lstat(path.join(file, entry))).isFile()) continue
        await add(`${name}/${entry}`)
      }
      return
    }
    if (!info.isFile()) throw new Errors.Cli(`Plugin file '${name}' is not a regular file`)
    budget.bytes -= info.size
    if (budget.bytes < 0) throw new Errors.Cli(`The plugin is larger than ${AgentPlugin.MAX_PACKAGE_BYTES} bytes`)
    files.push({ path: name, content: (await readFile(file)).toString("base64") })
  }

  const names = await readdir(root)
  if (!names.includes("plugin.json")) throw new Errors.Cli(`'${folder}' has no plugin.json`)
  for (const name of [...ROOT_FILES, "skills"].filter((entry) => names.includes(entry))) await add(name)
  // Only the folder's name is sent, not where it is on this machine.
  return { source: path.basename(root) || "plugin", files }
}

/**
 * Writes an exported package into a folder that is new or empty, so nothing is overwritten and no link or old file
 * becomes part of the package. The server's paths are checked before anything is written.
 */
export async function write(files: AgentPlugin.Export["files"], target: string, cwd: string) {
  const names = files.map((file) => file.path)
  const [issue] = Manifest.skillFileIssues(names)
  const refused =
    issue?.index ??
    names.findIndex((name) => {
      const [first, ...rest] = name.split("/")
      const inPackage = rest.length ? first === "skills" && rest.length > 1 : ROOT_FILES.includes(name)
      return !inPackage || rest.some((part) => part.toLowerCase() === ".git")
    })
  if (refused >= 0)
    throw new Errors.Cli(`The server sent a file path that is not allowed, '${names[refused]}'; nothing was written`)
  const directory = path.resolve(cwd, target)
  const found = await lstat(directory).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return undefined
    throw cause
  })
  if (found && (!found.isDirectory() || (await readdir(directory)).length))
    throw new Errors.Cli(`'${target}' exists and is not an empty folder; nothing was written`)
  for (const file of files) {
    const destination = path.join(directory, file.path)
    await mkdir(path.dirname(destination), { recursive: true })
    // Exclusive: an existing file or link is never written through.
    await writeFile(destination, Buffer.from(file.content, "base64"), { flag: "wx" })
  }
}

/** What the package holds and every part that was left out, with why. */
export function formatExport(exported: AgentPlugin.Export) {
  const { name, version } = exported.plugin
  return [
    `Plugin ${name}${version === undefined ? "" : ` ${version}`}`,
    ...exported.included.map((item) => `included  ${item.kind}:${item.name}  version ${item.version}  (${item.id})`),
    ...exported.omitted.flatMap((item) => [
      `omitted   ${item.name === undefined ? item.id : `${item.name} (${item.id})`}${item.field ? `  ${item.field}` : ""}`,
      `  ${item.reason}: ${item.message}`,
    ]),
  ]
    .map((line) => `${printable(line)}\n`)
    .join("")
}

/** One line per item, with what a reviewer has to act on under it. */
export function format(preview: AgentPlugin.Preview) {
  const { name, version } = preview.plugin
  const items = preview.items.flatMap((item) => [
    `${(item.applied ? `${item.action}d` : item.action).padEnd(10)}${item.key}${item.url ? `  ${item.url}` : ""}`,
    ...(item.reason ? [`  ${item.reason}: ${item.message ?? ""}`] : []),
    ...(item.files?.length ? [`  files: ${item.files.join(", ")}`] : []),
    ...(item.secretHeaders ? [`  needs a secret for headers: ${item.secretHeaders.join(", ")}`] : []),
    ...(item.edited ? ["  edited here since the last import; it is overwritten only when named in apply"] : []),
  ])
  return [`Plugin ${name}${version === undefined ? "" : ` ${version}`}`, ...items]
    .map((line) => `${printable(line)}\n`)
    .join("")
}

/** Names and messages come from the package, which must not be able to drive the terminal. */
export function printable(text: string) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "?")
}
