export * as KnowledgeFiles from "./knowledge-files"

import type { Knowledge } from "@xone/contracts/knowledge"

import type { FileStore } from "./file-store"

export const TEXT_TYPE = "text/plain; charset=utf-8"

/** The original bytes, extracted text and OCR page keys for one knowledge document. */
export function keys(document: Pick<Knowledge.Document, "id">): [string, string, string] {
  const root = `knowledge/${document.id}`
  return [`${root}/original`, `${root}/text.txt`, `${root}/ocr.json`]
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

/** Keeps what the OCR service read, so rebuilding passages does not call it again. */
export async function putPages(store: FileStore.Store, document: Knowledge.Document, pages: string[]): Promise<void> {
  await store.put(keys(document)[2], JSON.stringify(pages), "application/json")
}

/** The pages the OCR service read, when it has read this document. */
export async function pages(store: FileStore.Store, document: Knowledge.Document): Promise<string[] | undefined> {
  const blob = await store.get(keys(document)[2])
  return blob?.json() as Promise<string[] | undefined>
}
