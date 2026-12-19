export * as FileStore from "./file-store"

import { Id } from "@xone/contracts/id"
import type { Toolbox } from "@xone/contracts/toolbox"

/** Where uploaded files and their extracted text live, by key. */
export interface Store {
  put(key: string, data: Uint8Array<ArrayBuffer> | string, contentType: string): Promise<void>
  /** Undefined when nothing is stored under the key. */
  get(key: string): Promise<Blob | undefined>
  /** Removing a key that holds nothing is not an error. */
  remove(keys: string[]): Promise<void>
}

/** Content-addressed keys for a skill file's original and its extracted text. */
export function contentKeys(hash: string): [string, string] {
  return [`skills/${hash}/original`, `skills/${hash}/text.txt`]
}

/** The skill-scoped keys used before content addressing; startup migrates them to `contentKeys`. */
export function legacyKeys(skillID: string, fileID: string): [string, string] {
  return [`skills/${skillID}/${fileID}/original`, `skills/${skillID}/${fileID}/text.txt`]
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const blobs = new Map<string, Blob>()
  return {
    put: async (key, data, contentType) => void blobs.set(key, new Blob([data], { type: contentType })),
    get: async (key) => blobs.get(key),
    remove: async (keys) => keys.forEach((key) => blobs.delete(key)),
  }
}

export const OPENAPI_CONTENT_TYPE = "application/json"
const OPENAPI_PREFIX = "openapi/"

/** The file-store key of one stored OpenAPI document. */
export function openApiDocumentKey(fileID: string): string {
  return `${OPENAPI_PREFIX}${fileID}`
}

/** Lowercase hex SHA-256 of the UTF-8 document text. */
export function sha256Text(text: string): string {
  return new Bun.CryptoHasher("sha256").update(new TextEncoder().encode(text)).digest("hex")
}

/** Stores an OpenAPI document under a new (or supplied) file ID and returns the reference a source holds. */
export async function putOpenApiDocument(
  files: Store,
  document: unknown,
  options: { fileID?: string } = {},
): Promise<Toolbox.OpenApiDocument> {
  const text = typeof document === "string" ? document : JSON.stringify(document)
  if (text === undefined) throw new Error("The OpenAPI document cannot be serialized to JSON.")
  const fileID = options.fileID ?? Id.create("file")
  await files.put(openApiDocumentKey(fileID), text, OPENAPI_CONTENT_TYPE)
  return { fileID, hash: sha256Text(text) }
}

export type OpenApiReadError = "missing" | "hash_mismatch" | "invalid_json"

/** Loads the stored document after verifying its reference hash and JSON syntax. */
export async function getOpenApiDocument(
  files: Store,
  ref: Toolbox.OpenApiDocument,
): Promise<{ document: unknown; text: string } | { error: OpenApiReadError }> {
  const blob = await files.get(openApiDocumentKey(ref.fileID))
  if (!blob) return { error: "missing" }
  const text = await blob.text()
  if (sha256Text(text) !== ref.hash) return { error: "hash_mismatch" }
  try {
    return { document: JSON.parse(text), text }
  } catch {
    return { error: "invalid_json" }
  }
}
