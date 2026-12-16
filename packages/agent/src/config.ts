export * as Config from "./config"

import path from "node:path"

/** Bootstrap environment only: secrets, connection URLs, storage endpoints and the working directory. */
export interface Resolved {
  /** Where runs, agents and settings are stored (PostgreSQL). */
  databaseURL: string
  /** Where files attached to skills are stored: any S3-compatible service, MinIO locally. */
  files: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string }
  /** The server working directory: default workspace paths resolve from here. */
  directory: string
  apiKey: string
  baseURL: string | undefined
  port: number
}

export interface LoadOptions {
  /** The server working directory. Defaults to the repository root containing this package. */
  directory?: string
  /** The environment, passed in by the app (`process.env`): this package never reads it itself. */
  env: Record<string, string | undefined>
}

/** Reads the bootstrap environment validated once at startup. Behavior settings live in the admin settings API. */
export async function load(options: LoadOptions): Promise<Resolved> {
  const env = present(options.env)
  if (!env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY in .env")
  const directory = options.directory ?? path.resolve(import.meta.dir, "../../..")
  return {
    directory: path.resolve(directory),
    apiKey: env.OPENAI_API_KEY,
    baseURL: env.OPENAI_BASE_URL,
    port: Number(env.XONE_PORT ?? 3001),
    databaseURL: env.XONE_DATABASE_URL ?? "postgres://xone:xone@127.0.0.1:5433/xone",
    // Defaults match docker-compose.yml's local MinIO.
    files: {
      endpoint: env.XONE_S3_ENDPOINT ?? "http://127.0.0.1:9000",
      bucket: env.XONE_S3_BUCKET ?? "xone-files",
      accessKeyId: env.XONE_S3_ACCESS_KEY ?? "xone",
      secretAccessKey: env.XONE_S3_SECRET_KEY ?? "xone-secret",
    },
  }
}

/** A blank line in .env (`KEY=`) means "not set". */
function present(env: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(env).filter((entry) => !!entry[1]?.trim())) as Record<
    string,
    string | undefined
  >
}
