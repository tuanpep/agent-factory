export * as Skill from "./skill"

import { readdir } from "node:fs/promises"
import path from "node:path"

import { z } from "zod"

import { Frontmatter } from "./frontmatter"
import { Tool } from "./tool"

export interface Info {
  name: string
  description: string
  /** The instructions the model gets from `read_skill`. */
  body: string
  file: string
}

export const TOOL = "read_skill"

export class Error extends globalThis.Error {
  override name = "SkillError"
}

const NAME = /^[a-z0-9][a-z0-9_-]*$/i

/**
 * Skills are instructions the model reads only when relevant, so the prompt carries a one-line catalog, not the text.
 * Each is `<dir>/<name>.md` or `<dir>/<name>/SKILL.md`, with a header holding `description` and the body after it.
 * A missing folder means no skills.
 */
export async function load(dir: string): Promise<Info[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return []
    throw cause
  })
  const found = await Promise.all(
    entries
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(async (entry) => {
        if (entry.isDirectory()) {
          const file = path.join(dir, entry.name, "SKILL.md")
          return (await Bun.file(file).exists()) ? read(file, entry.name) : undefined
        }
        return entry.name.endsWith(".md")
          ? read(path.join(dir, entry.name), path.basename(entry.name, ".md"))
          : undefined
      }),
  )
  const skills = found.filter((skill) => skill !== undefined)
  const duplicate = skills.find((skill, index) => skills.findIndex((other) => other.name === skill.name) !== index)
  if (duplicate) throw new Error(`${duplicate.file}: a skill named '${duplicate.name}' already exists`)
  return skills
}

/** A short list to append to a prompt. Empty when there are no skills. */
export function catalog(skills: Info[]): string {
  if (!skills.length) return ""
  return [
    "# Skills",
    "",
    `Skills hold detailed instructions. When one matches the task, read it with ${TOOL} before you act.`,
    "",
    ...skills.map((skill) => `- ${skill.name}: ${skill.description}`),
  ].join("\n")
}

/** `read_skill {name}`. Needs at least one skill, because the schema lists the names. */
export function tool(skills: Info[]): Tool.Info {
  const [first, ...rest] = skills.map((skill) => skill.name)
  if (first === undefined) throw new Error("read_skill needs at least one skill")
  const byName = new Map(skills.map((skill) => [skill.name, skill]))
  return Tool.define({
    name: TOOL,
    readOnly: true,
    description:
      "Read the full instructions of a skill listed in the system prompt. Use it when a skill fits the task.",
    parameters: {
      type: "object",
      properties: { name: { type: "string", enum: [first, ...rest], description: "The skill to read." } },
      required: ["name"],
      additionalProperties: false,
    },
    input: z.object({ name: z.enum([first, ...rest]) }),
    async execute(input) {
      return byName.get(input.name)!.body
    },
  })
}

async function read(file: string, name: string): Promise<Info> {
  if (!NAME.test(name)) throw new Error(`${file}: skill name '${name}' may only use letters, digits, '-' and '_'`)
  const parsed = Frontmatter.parse(await Bun.file(file).text(), file)
  const unknown = parsed.entries.find((entry) => entry.key !== "description")
  if (unknown) throw new Error(`${file}:${unknown.line}: unknown key '${unknown.key}'. Known keys: description`)
  const description = parsed.entries[0]?.value
  if (!description) throw new Error(`${file}: 'description' is required`)
  if (!parsed.body) throw new Error(`${file}: the skill text (after the header) is empty`)
  return { name, description, body: parsed.body, file }
}
