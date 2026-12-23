export * as ConnectFlow from "./connect-flow"

import { z } from "zod"

import { Api } from "./api"
import { Connection } from "./connection"
import { ErrorBody } from "./error"

/**
 * The calls both sites make to connect the account a paused call needs. They are same-origin, so the browser's session
 * goes with them and no key is held.
 */
export class RequestError extends Error {
  override name = "ConnectionApiError"
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

type Scheme = Pick<Connection.Request, "toolboxID" | "authSchemeID">

/** A per-user secret name scoped to one toolbox auth scheme. */
export function secretName(request: Scheme) {
  const clean = (value: string) =>
    value
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toUpperCase()
  return `XONE_CONN_${clean(request.toolboxID)}_${clean(request.authSchemeID)}`
}

/** Starts the server-owned OAuth attempt and returns the provider URL to open. */
export async function startOAuth(request: Scheme): Promise<string> {
  const response = await call(
    Api.routes.connection.oauthStart.path,
    json("POST", { toolboxID: request.toolboxID, authSchemeID: request.authSchemeID, scope: "personal" }),
  )
  const parsed = Connection.OAuthStart.safeParse(await response.json())
  if (!parsed.success) throw new Error("The server did not return an authorization URL.")
  return parsed.data.authorizationUrl
}

/** True when the auth scheme is not an authorization-code OAuth scheme, so a credential is asked for instead. */
export function isOAuthUnsupported(cause: unknown): boolean {
  return (
    cause instanceof RequestError && cause.status === 400 && cause.message.includes("authorization-code auth scheme")
  )
}

/**
 * Stores the credential as a per-user secret and creates or updates the personal connection that uses it.
 * Returns the connection metadata; it never reads a secret value back.
 */
export async function saveSecret(request: Scheme, value: string): Promise<Connection.Metadata> {
  const name = secretName(request)
  await call(Api.routes.secret.put.path.replace(":name", encodeURIComponent(name)), json("PUT", { value }))
  const listed = await call(Api.routes.connection.list.path)
  const existing = z
    .array(Connection.Metadata)
    .parse(await listed.json())
    .find(
      (connection) =>
        connection.scope === "personal" &&
        connection.toolboxID === request.toolboxID &&
        connection.authSchemeID === request.authSchemeID,
    )
  const saved = existing
    ? await call(
        Api.routes.connection.update.path.replace(":connectionID", encodeURIComponent(existing.id)),
        json("PATCH", { secret: name }),
      )
    : await call(
        Api.routes.connection.create.path,
        json("POST", {
          toolboxID: request.toolboxID,
          authSchemeID: request.authSchemeID,
          scope: "personal",
          secret: name,
        }),
      )
  return Connection.Metadata.parse(await saved.json())
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
}

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(path, init)
  if (response.ok) return response
  const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
  throw new RequestError(
    response.status,
    body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
  )
}
