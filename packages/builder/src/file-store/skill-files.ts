export * as SkillFiles from "./skill-files"

import { Registry } from "@xone/contracts/registry"

import { FileStore } from "../file-store"
import { Hash } from "../hash"

export const TEXT_TYPE = "text/plain; charset=utf-8"

/** A skill file's content hash, which also names its content-addressed blob keys. */
export function hash(file: Registry.SkillFile): string {
  return Hash.file(file)
}

/** The content-addressed original and extracted text keys for a skill file. */
export function keys(file: Registry.SkillFile): [string, string] {
  return FileStore.contentKeys(hash(file))
}

/** Reads the skill files listed in a version spec snapshot. */
export function fromSnapshot(spec: Record<string, unknown>): Registry.SkillFile[] {
  const parsed = Registry.SkillFile.array().safeParse(spec.files)
  return parsed.success ? parsed.data : []
}

/** Stores an uploaded file's original bytes and extracted text under content-addressed keys. */
export async function put(
  store: FileStore.Store,
  file: Registry.SkillFile,
  bytes: Uint8Array<ArrayBuffer>,
  text: string,
): Promise<void> {
  const [original, extracted] = keys(file)
  await store.put(original, bytes, file.contentType)
  await store.put(extracted, text, TEXT_TYPE)
}

/** Copies legacy skill-scoped keys to content-addressed keys and removes the old keys. */
export async function migrate(
  store: FileStore.Store,
  skillID: string,
  files: readonly Registry.SkillFile[],
): Promise<void> {
  const seen = new Set<string>()
  for (const file of files) {
    if (seen.has(file.id)) continue
    seen.add(file.id)
    const [oldOriginal, oldText] = FileStore.legacyKeys(skillID, file.id)
    const [original, text] = keys(file)
    const originalBlob = await store.get(oldOriginal)
    const textBlob = await store.get(oldText)
    if (!originalBlob && !textBlob) continue
    if (originalBlob) await store.put(original, new Uint8Array(await originalBlob.arrayBuffer()), file.contentType)
    if (textBlob) await store.put(text, await textBlob.text(), TEXT_TYPE)
    await store.remove([oldOriginal, oldText])
  }
}
