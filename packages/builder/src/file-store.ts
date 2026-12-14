export * as FileStore from "./file-store"

/** Where uploaded files and their extracted text live, by key. */
export interface Store {
  put(key: string, data: Uint8Array<ArrayBuffer> | string, contentType: string): Promise<void>
  /** Undefined when nothing is stored under the key. */
  get(key: string): Promise<Blob | undefined>
  /** Removing a key that holds nothing is not an error. */
  remove(keys: string[]): Promise<void>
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
