export * as S3FileStore from "./s3"

import type { FileStore } from "../file-store"

export interface Options {
  /** Such as `http://127.0.0.1:9000` for the local MinIO. */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

/** Any S3-compatible service, MinIO included, through Bun's S3 client. The bucket must already exist. */
export function open(options: Options): FileStore.Store {
  const s3 = new Bun.S3Client(options)
  return {
    async put(key, data, contentType) {
      await s3.write(key, data, { type: contentType })
    },
    async get(key) {
      const file = s3.file(key)
      return (await file.exists())
        ? new Blob([await file.arrayBuffer()], { type: (await file.stat()).type })
        : undefined
    },
    async remove(keys) {
      await Promise.all(keys.map((key) => s3.delete(key)))
    },
  }
}
