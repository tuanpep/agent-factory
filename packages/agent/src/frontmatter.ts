export * as Frontmatter from "./frontmatter"

/** One `key: value` line of the header, with the 1-based line number in the file. */
export interface Entry {
  key: string
  value: string
  line: number
}

export interface Parsed {
  entries: Entry[]
  /** Everything after the closing `---`, trimmed. */
  body: string
}

export class Error extends globalThis.Error {
  override name = "FrontmatterError"
}

/**
 * Splits a markdown file into its header and body. Deliberately tiny and strict, not YAML: the header sits between
 * two `---` lines, each line is `key: value` (one optional pair of quotes is stripped), blank lines and `#` comments
 * are skipped, and a repeated key is an error. Errors name the file and the line.
 */
export function parse(text: string, file: string): Parsed {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/)
  if (lines[0]?.trim() !== "---") throw new Error(`${file}: must start with a '---' line`)
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---")
  if (close === -1) throw new Error(`${file}: the header is not closed with a '---' line`)

  const entries = lines
    .slice(1, close)
    .map((raw, index) => ({ raw, line: index + 2 }))
    .filter(({ raw }) => raw.trim() !== "" && !raw.trim().startsWith("#"))
    .map(({ raw, line }): Entry => {
      const colon = raw.indexOf(":")
      const key = raw.slice(0, colon).trim()
      if (colon === -1 || !key) throw new Error(`${file}:${line}: expected 'key: value', got '${raw.trim()}'`)
      return { key, value: unquote(raw.slice(colon + 1).trim()), line }
    })

  const seen = new Map<string, number>()
  entries.forEach((entry) => {
    const first = seen.get(entry.key)
    if (first !== undefined) throw new Error(`${file}:${entry.line}: '${entry.key}' is already set on line ${first}`)
    seen.set(entry.key, entry.line)
  })

  return {
    entries,
    body: lines
      .slice(close + 1)
      .join("\n")
      .trim(),
  }
}

function unquote(value: string) {
  const quote = value[0]
  return value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote) ? value.slice(1, -1) : value
}
