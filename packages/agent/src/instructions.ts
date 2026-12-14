export * as Instructions from "./instructions"

import path from "node:path"

export interface Options {
  /** The folder the files are relative to: the one holding the config. */
  directory: string
  /** File names to read, in order. */
  files: string[]
}

/**
 * Reads the listed instruction files (such as `AGENTS.md`) into one text, one `# Instructions from <file>` section
 * each, ready to put in front of an agent's prompt. The product wiring does that, not the engine.
 *
 * Explicit on purpose: only the listed files, resolved from the config folder, with no search up or down the tree.
 * A file that happens to sit in some parent or checked-out folder never reaches a prompt unasked, which keeps
 * prompt injection through stray files out. Missing files are skipped, so a shared config works in any checkout.
 */
export async function load(options: Options): Promise<string> {
  const sections = await Promise.all(
    options.files.map(async (file) => {
      const source = Bun.file(path.resolve(options.directory, file))
      const text = (await source.exists()) ? (await source.text()).trim() : ""
      return text ? `# Instructions from ${file}\n\n${text}` : undefined
    }),
  )
  return sections.filter((section) => section !== undefined).join("\n\n")
}
