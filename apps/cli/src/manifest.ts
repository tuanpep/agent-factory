export * as Manifest from "./manifest"

import { readFile } from "node:fs/promises"
import path from "node:path"

import type { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

export class Error extends globalThis.Error {
  override name = "ManifestError"
}

export interface Loaded {
  file: string
  directory: string
  value: unknown
  /** OpenAPI documents referenced by relative path, keyed by the manifest's `document` string. */
  documents: Record<string, unknown>
  documentErrors: Toolbox.FieldError[]
}

/** Read a YAML or JSON manifest and the OpenAPI documents next to it. */
export async function load(file: string, cwd = process.cwd()): Promise<Loaded> {
  const resolved = path.resolve(cwd, file)
  const text = await readFile(resolved, "utf8").catch((cause: unknown) => {
    throw new Error(`Cannot read manifest '${file}': ${message(cause)}`)
  })
  const value = parseText(text, resolved)
  const directory = path.dirname(resolved)
  const opened = await documents(value, directory)
  return { file: resolved, directory, value, documents: opened.documents, documentErrors: opened.errors }
}

/** Validate only the manifest schema and apply defaults, without checking whether the server can store it. */
export function info(value: unknown) {
  return ToolboxManifest.parse(value)
}

export function name(value: unknown): string | undefined {
  return record(value) && typeof value.name === "string" ? value.name : undefined
}

function parseText(text: string, file: string): unknown {
  const kind = path.extname(file).toLowerCase() === ".json" ? "JSON" : "YAML"
  try {
    return kind === "JSON" ? JSON.parse(text) : Bun.YAML.parse(text)
  } catch (cause) {
    throw new Error(`Cannot parse '${file}' as ${kind}: ${message(cause)}`)
  }
}

type Opened = { key: string; document: unknown } | { error: Toolbox.FieldError } | undefined

async function documents(value: unknown, directory: string) {
  const sources = record(value) && Array.isArray(value.sources) ? value.sources : []
  const opened = await Promise.all(
    sources.map(async (source, index): Promise<Opened> => {
      if (!record(source) || source.type !== "openapi" || typeof source.document !== "string") return undefined
      const at = ["sources", index, "document"]
      const document = source.document
      const text = await readFile(path.resolve(directory, document), "utf8").catch(() => undefined)
      if (text === undefined)
        return { error: { path: at, message: `OpenAPI document '${document}' could not be read` } }
      try {
        return { key: document, document: JSON.parse(text) as unknown }
      } catch {
        return { error: { path: at, message: `OpenAPI document '${document}' is not valid JSON` } }
      }
    }),
  )
  const files: [string, unknown][] = []
  const errors: Toolbox.FieldError[] = []
  for (const entry of opened) {
    if (!entry) continue
    if ("error" in entry) errors.push(entry.error)
    else files.push([entry.key, entry.document])
  }
  return { documents: Object.fromEntries(files), errors }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function message(cause: unknown) {
  return cause instanceof globalThis.Error ? cause.message : String(cause)
}
