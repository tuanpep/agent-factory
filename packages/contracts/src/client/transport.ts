export * as ClientTransport from "./transport"

import type { z } from "zod"

import { Api } from "../api"
import { ErrorBody } from "../error"

export interface Options {
  /** Server origin. Empty means the current site, which is how the sites reach it through Next. */
  baseUrl?: string
  fetch?: typeof fetch
  /** Bearer token sent with every request when set. */
  token?: string
}

/** A manifest export as the server sends it: its encoded file bytes, media type and file name. */
export interface ExportedFile {
  content: Uint8Array
  contentType: string
  filename: string | undefined
}

export class Error extends globalThis.Error {
  override name = "ClientError"
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: ErrorBody.Field[],
    readonly current?: unknown,
  ) {
    super(message)
  }
}

type Route = { method: string; path: string }
type Init = {
  params?: Record<string, string>
  query?: Record<string, string | number | undefined>
  body?: unknown
  /** Sent as is, with its own type, instead of as JSON. */
  file?: Blob
  fileName?: string
  signal?: AbortSignal
  headers?: Record<string, string>
}

/** The request and response plumbing every domain of the client shares. */
export function create(options: Options = {}) {
  const baseUrl = options.baseUrl ?? ""
  const doFetch = options.fetch ?? fetch

  async function send(route: Route, init: Init = {}) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(init.query ?? {})) if (value !== undefined) params.set(key, String(value))
    const query = params.size ? `?${params}` : ""
    const json = init.body !== undefined
    const headers: Record<string, string> = init.file
      ? {
          "Content-Type": init.file.type || "application/octet-stream",
          [Api.FILE_NAME_HEADER]: encodeURIComponent(init.fileName ?? "file"),
        }
      : json
        ? { "Content-Type": "application/json" }
        : {}
    Object.assign(headers, init.headers)
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    const response = await doFetch(baseUrl + Api.path(route.path, init.params) + query, {
      method: route.method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: init.file ?? (json ? JSON.stringify(init.body) : undefined),
      signal: init.signal,
    })
    if (response.ok) return response
    const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
    throw new Error(
      response.status,
      body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
      body.success ? body.data.error.fields : undefined,
      body.success ? body.data.error.current : undefined,
    )
  }

  async function read<T>(response: Response, schema: z.ZodType<T>) {
    return schema.parse(await response.json())
  }

  return { send, read }
}
export type Transport = ReturnType<typeof create>

export async function exported(response: Response): Promise<ExportedFile> {
  const disposition = response.headers.get("content-disposition")
  const fallback = disposition?.match(/filename="?([^";]+)"?/)?.[1]?.trim()
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  return {
    content: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") ?? "",
    filename: encoded ? (decodeFilename(encoded) ?? fallback) : fallback,
  }
}

function decodeFilename(encoded: string) {
  try {
    return decodeURIComponent(encoded)
  } catch {
    return undefined
  }
}

/** Query values without the unset ones, so `undefined` never reaches the URL. */
export function defined(query: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined))
}

export function definedNumbers(query: Record<string, string | number | undefined>) {
  return Object.fromEntries(
    Object.entries(query).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]])),
  )
}
