export * as Connection from "./connection"

import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"
import { ErrorBody } from "@xone/contracts/error"

import { Errors } from "./errors"

export interface Options {
  baseUrl: string
  token: string
  client: Client.Client
}

export interface Input {
  env: Record<string, string | undefined>
  url?: string
}

/** Build a typed client for the server with a bearer token from the environment or a sign-in with a personal access token. */
export async function connect(input: Input): Promise<Options> {
  const baseUrl = origin(input)
  const token = await tokenFor(baseUrl, input.env)
  return { baseUrl, token, client: Client.create({ baseUrl, token }) }
}

function origin(input: Input) {
  const configured = input.url ?? input.env.XONE_SERVER_URL ?? `http://localhost:${input.env.XONE_PORT || "3001"}`
  return configured.replace(/\/+$/, "")
}

async function tokenFor(baseUrl: string, env: Record<string, string | undefined>) {
  const provided = env.XONE_TOKEN?.trim()
  if (provided) return provided
  const email = env.XONE_EMAIL?.trim()
  const password = env.XONE_PASSWORD
  if (!email || !password)
    throw new Errors.Usage("Set XONE_TOKEN, or XONE_EMAIL and XONE_PASSWORD to obtain a bearer token.")
  const login = await fetch(baseUrl + Api.routes.auth.login.path, {
    method: Api.routes.auth.login.method,
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password }),
  })
  if (!login.ok) throw await failure(login)
  const user = Auth.User.parse(await login.json())
  const cookie = sessionCookie(login.headers)
  if (!cookie) throw new Errors.Cli("Sign-in response did not set a session cookie.")
  const created = await fetch(baseUrl + Api.routes.token.create.path, {
    method: Api.routes.token.create.method,
    headers: { "content-type": "application/json", origin: baseUrl, cookie },
    body: JSON.stringify({
      name: "xone-cli",
      scopes: user.role === "admin" ? ["read", "write", "admin"] : ["read", "write"],
    }),
  })
  if (!created.ok) throw await failure(created)
  return Auth.CreatedToken.parse(await created.json()).token
}

function sessionCookie(headers: Headers) {
  const extended = headers as Headers & { getSetCookie?: () => string[] }
  const header = headers.get("set-cookie")
  const cookies = extended.getSetCookie?.() ?? (header ? [header] : [])
  return cookies
    .map((cookie) => cookie.split(";")[0]?.trim())
    .find((pair) => pair !== undefined && pair.includes("=") && !pair.endsWith("="))
}

async function failure(response: Response) {
  const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
  return new Client.Error(
    response.status,
    body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  )
}
