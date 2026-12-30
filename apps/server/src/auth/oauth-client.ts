export * as OAuthClient from "./oauth-client"

import type { IdentityStore } from "@xone/builder/identity-store"
import { OAuthClient as Contract } from "@xone/contracts/oauth-client"
import type { Settings } from "@xone/contracts/settings"
import { HttpRequest } from "@xone/tools/http-request"
import { z } from "zod"

/**
 * Who may ask a person to sign in: a client whose ID is the `https` address of its metadata document, or one an admin
 * added. See docs/proposals/mcp-sign-in.md.
 */

export const TIMEOUT_MS = 5000
export const MAX_BYTES = 10 * 1024
export const MIN_CACHE_MS = 5 * 60 * 1000
export const MAX_CACHE_MS = 24 * 60 * 60 * 1000
export const FAILURE_CACHE_MS = 60 * 1000
/** Uncached fetches one person may cause within the window. */
export const MAX_FETCHES = 10
export const FETCH_WINDOW_MS = 10 * 60 * 1000
const MAX_CACHED = 500

export interface Client {
  id: string
  name: string
  redirectURIs: string[]
}

/** `error` is shown to the person. It never sends the browser anywhere. */
export type Resolved = { client: Client } | { error: string }

const Document = z.object({
  client_id: z.string(),
  client_name: z
    .string()
    .transform((value) => [...value.replace(Contract.UNSAFE_NAME, "").trim()].slice(0, Contract.NAME_MAX_LENGTH))
    .pipe(z.array(z.string()).min(1))
    .transform((characters) => characters.join("").trim()),
  redirect_uris: Contract.RedirectUris,
  token_endpoint_auth_method: z.unknown().optional(),
})

export function create(options: {
  identity: Pick<IdentityStore.Store, "oauthClient">
  /** Give a read of the stored settings where a change made by another server must count at once. */
  settings: () => Settings.Info | Promise<Settings.Info>
  /** The outbound transport. Tests point it at a local server. */
  send?: typeof HttpRequest.send
  now?: () => number
}) {
  const send = options.send ?? HttpRequest.send
  const now = options.now ?? Date.now
  const cache = new Map<string, { until: number; resolved: Resolved }>()
  const fetches = new Map<string, number[]>()

  const signIn = async () => {
    const { mcpServer } = await options.settings()
    return mcpServer.enabled && mcpServer.signIn.enabled ? mcpServer.signIn : undefined
  }
  const listed = (current: Settings.Info["mcpServer"]["signIn"], url: URL) =>
    current.clients === "any" || current.allowedHosts.includes(url.hostname)

  /**
   * Whether the client may still be issued tokens and use them. It never fetches, so anyone may cause this check.
   */
  const accepted = async (clientID: string): Promise<boolean> => {
    const current = await signIn()
    if (!current) return false
    if (clientID.startsWith("ocl_")) return (await options.identity.oauthClient(clientID)) !== undefined
    const url = documentUrl(clientID)
    return url !== undefined && listed(current, url)
  }

  /** The client behind an authorization request. `userID` is the signed-in person asking. */
  const resolve = async (clientID: string, userID: string): Promise<Resolved> => {
    const current = await signIn()
    if (!current) return { error: "Signing in apps is turned off." }
    if (clientID.startsWith("ocl_")) {
      const record = await options.identity.oauthClient(clientID)
      return record
        ? { client: { id: record.id, name: record.name, redirectURIs: record.redirectURIs } }
        : { error: "Unknown client." }
    }
    const url = documentUrl(clientID)
    if (!url) return { error: "Unknown client: its ID must be the https address of its metadata document." }
    if (!listed(current, url))
      return { error: `Apps from ${url.hostname} are not accepted. An admin can add the host.` }
    const cached = cache.get(clientID)
    if (cached && cached.until > now()) return cached.resolved
    const recent = (fetches.get(userID) ?? []).filter((time) => time > now() - FETCH_WINDOW_MS)
    if (recent.length >= MAX_FETCHES) return { error: "Too many sign-in requests. Try again in a few minutes." }
    fetches.set(userID, [...recent, now()])
    const fetched = await load(url, clientID)
    const ttl = "client" in fetched.resolved ? fetched.ttlMs : FAILURE_CACHE_MS
    cache.delete(clientID)
    cache.set(clientID, { until: now() + ttl, resolved: fetched.resolved })
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
    return fetched.resolved
  }

  const load = async (url: URL, clientID: string): Promise<{ resolved: Resolved; ttlMs: number }> => {
    const failed = (reason: string) => ({
      resolved: { error: `The client document cannot be used: ${reason}.` },
      ttlMs: FAILURE_CACHE_MS,
    })
    // No policy: the operator's approved internal hosts must not open a way to them from a client's address.
    const response = await send({
      url,
      method: "GET",
      headers: { accept: "application/json" },
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      maxRedirects: 0,
      retries: 0,
      overflow: "error",
    }).catch((cause: unknown) => (cause instanceof HttpRequest.Failure ? cause : Promise.reject(cause)))
    if (response instanceof HttpRequest.Failure) return failed(reasonFor(response))
    if (response.status !== 200) return failed(`its server answered with status ${response.status}`)
    const type = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ?? ""
    if (!/^application\/([\w.-]+\+)?json$/.test(type)) return failed("it is not served as JSON")
    const body = await Promise.resolve()
      .then(() => JSON.parse(response.body) as unknown)
      .catch(() => undefined)
    const parsed = Document.safeParse(body)
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0]
      return failed(field === undefined ? "it is not a JSON object" : `its ${String(field)} is missing or invalid`)
    }
    const document = parsed.data
    if (document.client_id !== clientID) return failed("its client_id is not the address it was fetched from")
    if (document.token_endpoint_auth_method !== undefined && document.token_endpoint_auth_method !== "none")
      return failed("it requires key or secret authentication, which is not supported. Only 'none' is")
    return {
      resolved: { client: { id: clientID, name: document.client_name, redirectURIs: document.redirect_uris } },
      ttlMs: cacheFor(response.headers, now()),
    }
  }

  return { resolve, accepted }
}

/** The address of a metadata document: canonical `https` with a path, and no user, query, fragment or dot segments. */
function documentUrl(clientID: string): URL | undefined {
  if (clientID.length > 2048 || /[?#]/.test(clientID) || !URL.canParse(clientID)) return undefined
  const url = new URL(clientID)
  // Parsing removes dot segments and rewrites other spellings, so only an address written this way survives it.
  const canonical = url.href === clientID && url.protocol === "https:"
  return canonical && !url.username && !url.password && url.pathname !== "/" ? url : undefined
}

/** Words for the person that say nothing about our network. */
function reasonFor(failure: HttpRequest.Failure) {
  if (failure.kind === "egress") return "its host does not resolve to a public address"
  if (failure.kind === "timeout") return `its server did not answer within ${TIMEOUT_MS / 1000} seconds`
  if (failure.kind === "limit") return `it is larger than ${MAX_BYTES / 1024} KB`
  if (failure.kind === "redirect") return "its address redirects, which is not allowed"
  if (failure.kind === "http") return `its server answered with status ${failure.status}`
  return "its server could not be reached"
}

/** How long the response allows the document to be kept, within our limits. */
function cacheFor(headers: HttpRequest.Response["headers"], now: number) {
  const control = headers["cache-control"]?.toLowerCase() ?? ""
  const maxAge = /(?:^|[,\s])max-age=(\d+)/.exec(control)?.[1]
  const wanted = /no-store|no-cache/.test(control)
    ? 0
    : maxAge !== undefined
      ? Number(maxAge) * 1000
      : Date.parse(headers.expires ?? "") - now
  return Math.min(Math.max(wanted || 0, MIN_CACHE_MS), MAX_CACHE_MS)
}
