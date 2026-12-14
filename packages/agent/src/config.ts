export * as Config from "./config"

import path from "node:path"

import { Config as ConfigContract } from "@xone/contracts/config"

export const FILE = "xone.json"

export interface Resolved {
  /** Where configuration such as agents is stored (PostgreSQL). */
  databaseURL: string
  /** Where files attached to skills are stored: any S3-compatible service, MinIO locally. */
  files: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string }
  /** The folder holding xone.json: relative paths in it resolve from here. */
  directory: string
  info: ConfigContract.Info
  model: string
  apiKey: string
  baseURL: string | undefined
  port: number
  workspaceDir: string
  /** The run database, eval results and other local state. Git-ignored. */
  dataDir: string
}

export interface LoadOptions {
  /** Where to start looking for xone.json, walking up. Defaults to the working directory. */
  directory?: string
  /** The environment, passed in by the app (`process.env`): this package never reads it itself. */
  env: Record<string, string | undefined>
}

export class Error extends globalThis.Error {
  override name = "ConfigError"
}

/** Reads xone.json (or $XONE_CONFIG) and the given environment, validated once at startup. */
export async function load(options: LoadOptions): Promise<Resolved> {
  const env = present(options.env)
  const start = options.directory ?? process.cwd()
  const file = env.XONE_CONFIG ? path.resolve(env.XONE_CONFIG) : await find(start)
  const directory = file ? path.dirname(file) : path.resolve(start)
  const parsed = ConfigContract.Info.safeParse(file ? await Bun.file(file).json() : {})
  if (!parsed.success) throw new Error(`Invalid ${file}:\n${format(parsed.error.issues)}`)
  if (!env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY in .env")
  return {
    directory,
    info: parsed.data,
    model: env.MODEL ?? parsed.data.model,
    apiKey: env.OPENAI_API_KEY,
    baseURL: env.OPENAI_BASE_URL,
    port: Number(env.XONE_PORT ?? 3001),
    workspaceDir: path.resolve(directory, parsed.data.workspace),
    dataDir: path.resolve(directory, ".xone"),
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

async function find(start: string): Promise<string | undefined> {
  const candidate = path.join(start, FILE)
  if (await Bun.file(candidate).exists()) return candidate
  const parent = path.dirname(start)
  if (parent === start) return undefined
  return find(parent)
}

/** A blank line in .env (`KEY=`) means "not set". */
function present(env: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(env).filter((entry) => !!entry[1]?.trim())) as Record<
    string,
    string | undefined
  >
}

function format(issues: { path: PropertyKey[]; message: string }[]) {
  return issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`).join("\n")
}
