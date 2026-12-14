export * as AgentFiles from "./files"

import { readdir } from "node:fs/promises"
import path from "node:path"

import { Agent as AgentContract } from "@xone/contracts/agent"
import { Permission } from "@xone/contracts/permission"
import { z } from "zod"

import { Agent } from "../agent"
import { Frontmatter } from "../frontmatter"

/**
 * Agents as markdown files: `<dir>/<name>.md`. The header holds the definition, the body is the prompt.
 *
 *     ---
 *     description: What the agent is for (required)
 *     name: researcher            (default: the file name)
 *     tools: list_files, read_file (comma list, or * for every tool; default *)
 *     model: a key of the engine's models
 *     maxSteps: 6
 *     mode: primary | subagent | all
 *     subagents: other, agents
 *     permission.write_file: ask  (allow | ask | deny, one line per tool; * for every tool)
 *     ---
 *     The prompt.
 *
 * Output schemas, hooks and budgets hold code and numbers a header cannot express safely: they stay in code
 * (`Agent.define`). An unknown key is an error, so a typo never silently loosens an agent.
 */
export class Error extends globalThis.Error {
  override name = "AgentFileError"
}

const PERMISSION = "permission."

const Header = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "use letters, digits, '-' and '_'"),
  description: z.string().trim().min(1),
  tools: z
    .string()
    .transform((value) => (value.trim() === "*" ? ("*" as const) : list(value)))
    .optional(),
  model: z.string().min(1).optional(),
  maxSteps: z.coerce.number().int().positive().optional(),
  mode: AgentContract.Mode.optional(),
  subagents: z.string().transform(list).optional(),
  permission: Permission.Ruleset.optional(),
})

const KEYS = ["name", "description", "tools", "model", "maxSteps", "mode", "subagents"]

/** Loads every `*.md` file of the folder, sorted by file name. A missing folder means no agents. */
export async function load(dir: string): Promise<Agent.Info[]> {
  const names = await readdir(dir).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return []
    throw cause
  })
  const files = names.filter((name) => name.endsWith(".md")).sort()
  return Promise.all(files.map(async (name) => read(path.join(dir, name))))
}

async function read(file: string): Promise<Agent.Info> {
  const parsed = Frontmatter.parse(await Bun.file(file).text(), file)
  const fields: Record<string, string> = { name: path.basename(file, ".md") }
  const permission: Record<string, string> = {}
  parsed.entries.forEach((entry) => {
    if (entry.key.startsWith(PERMISSION) && entry.key.length > PERMISSION.length)
      permission[entry.key.slice(PERMISSION.length)] = entry.value
    else if (KEYS.includes(entry.key)) fields[entry.key] = entry.value
    else
      throw new Error(
        `${file}:${entry.line}: unknown key '${entry.key}'. Known keys: ${[...KEYS, `${PERMISSION}<tool>`].join(", ")}`,
      )
  })
  const header = Header.safeParse({ ...fields, permission: Object.keys(permission).length ? permission : undefined })
  if (!header.success) {
    const details = header.error.issues.map((issue) => `${issue.path.join(".") || "header"}: ${issue.message}`)
    throw new Error(`${file}: ${details.join("; ")}`)
  }
  if (!parsed.body) throw new Error(`${file}: the prompt (the text after the header) is empty`)
  return Agent.define({ ...header.data, tools: header.data.tools ?? "*", prompt: parsed.body })
}

function list(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
}
