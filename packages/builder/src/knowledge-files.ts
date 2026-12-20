export * as KnowledgeFiles from "./knowledge-files"

import type { Knowledge } from "@xone/contracts/knowledge"

import type { FileStore } from "./file-store"

export const TEXT_TYPE = "text/plain; charset=utf-8"

/** The original bytes and extracted text keys for one knowledge document. */
export function keys(document: Pick<Knowledge.Document, "id">): [string, string] {
  return [`knowledge/${document.id}/original`, `knowledge/${document.id}/text.txt`]
}

/** Stores a document's original bytes and extracted text under its own keys. */
export async function put(
  store: FileStore.Store,
  document: Knowledge.Document,
  bytes: Uint8Array<ArrayBuffer>,
  text: string,
): Promise<void> {
  const [original, extracted] = keys(document)
  await store.put(original, bytes, document.contentType)
  await store.put(extracted, text, TEXT_TYPE)
}

/** Reads a document's stored extracted text, when present. */
export async function text(store: FileStore.Store, document: Knowledge.Document): Promise<string | undefined> {
  const blob = await store.get(keys(document)[1])
  return blob?.text()
}
