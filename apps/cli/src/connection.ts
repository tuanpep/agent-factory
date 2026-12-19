export * as Connection from "./connection"

import { Client } from "@xone/contracts/client"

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

/** Build a typed client for the server with a bearer token from the environment or `/api/auth/token`. */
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
  const session = await Client.create({ baseUrl }).auth.token({ email, password })
  return session.token
}
