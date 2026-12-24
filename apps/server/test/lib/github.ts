import type { Github } from "../../src/auth/github"

export interface GithubEmail {
  email: string
  verified: boolean
  primary: boolean
}

export interface GithubUser {
  id: number
  login: string
  name?: string | null
  /** The public profile address on `/user`. */
  email?: string | null
  emails: GithubEmail[]
  /** Failures for negative tests. */
  tokenError?: string
  emailsStatus?: number
  emailsRedirect?: string
  hang?: "token" | "user" | "emails"
}

export interface GithubServer {
  endpoints: Github.Endpoints
  clientID: string
  clientSecret: string
  /** Every access and refresh token issued, for leak checks. */
  tokens: () => string[]
  /** Paths of the calls that reached the server, in order. */
  requests: () => string[]
  authorize(authorizationUrl: string, user: GithubUser): { callbackUrl: string; params: URLSearchParams; code: string }
  close(): void
}

interface PendingCode {
  challenge: string
  redirectUri: string
  user: GithubUser
}

const API_VERSION = "2026-03-10"
const never = () => new Promise<Response>(() => {})

/** A small real GitHub for tests: the OAuth web flow and the two REST calls, as strict as the adapter must be. */
export function startGithub(options: { clientID: string; clientSecret: string }): GithubServer {
  const { clientID, clientSecret } = options
  const codes = new Map<string, PendingCode>()
  const sessions = new Map<string, GithubUser>()
  const issued: string[] = []
  const requests: string[] = []

  /** GitHub reports token failures with HTTP 200. */
  const tokenError = (error: string) => Response.json({ error, error_description: "refused" })

  async function token(request: Request) {
    if (request.headers.get("accept") !== "application/json") return new Response("form", { status: 406 })
    if (!request.headers.get("user-agent")) return new Response("user agent required", { status: 403 })
    if (request.headers.has("authorization")) return tokenError("the secret belongs in the body")
    const body = new URLSearchParams(await request.text())
    if (body.get("client_id") !== clientID || body.get("client_secret") !== clientSecret)
      return tokenError("incorrect_client_credentials")
    const code = body.get("code") ?? ""
    const pending = codes.get(code)
    if (!pending) return tokenError("bad_verification_code")
    codes.delete(code)
    if (body.get("redirect_uri") !== pending.redirectUri) return tokenError("redirect_uri_mismatch")
    const verifier = body.get("code_verifier") ?? ""
    const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url")
    if (!verifier || challenge !== pending.challenge) return tokenError("bad_verification_code")
    if (pending.user.hang === "token") return never()
    if (pending.user.tokenError) return tokenError(pending.user.tokenError)
    const access = `ghu_${crypto.randomUUID()}`
    const refresh = `ghr_${crypto.randomUUID()}`
    issued.push(access, refresh)
    sessions.set(access, pending.user)
    return Response.json({
      access_token: access,
      token_type: "bearer",
      scope: "user:email",
      expires_in: 28800,
      refresh_token: refresh,
      refresh_token_expires_in: 15811200,
    })
  }

  function api(request: Request, url: URL) {
    if (request.headers.get("accept") !== "application/vnd.github+json") return new Response("accept", { status: 415 })
    if (request.headers.get("x-github-api-version") !== API_VERSION) return new Response("version", { status: 400 })
    if (request.headers.get("user-agent") !== "oauth-client") return new Response("user agent", { status: 403 })
    const user = sessions.get((request.headers.get("authorization") ?? "").replace(/^Bearer /, ""))
    if (!user) return new Response("bad credentials", { status: 401 })
    if (url.pathname === "/user") {
      if (user.hang === "user") return never()
      return Response.json({ id: user.id, login: user.login, name: user.name ?? null, email: user.email ?? null })
    }
    if (url.pathname !== "/user/emails" || url.searchParams.get("per_page") !== "100")
      return new Response("not found", { status: 404 })
    if (user.hang === "emails") return never()
    if (user.emailsRedirect) return Response.redirect(user.emailsRedirect, 302)
    if (user.emailsStatus) return Response.json({ message: "refused" }, { status: user.emailsStatus })
    return Response.json(user.emails.map((entry) => ({ ...entry, visibility: null })))
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      requests.push(url.pathname)
      if (url.pathname === "/login/oauth/access_token" && request.method === "POST") return token(request)
      return api(request, url)
    },
  })
  const base = `http://127.0.0.1:${server.port}`
  const endpoints: Github.Endpoints = {
    issuer: `${base}/login/oauth`,
    authorizationEndpoint: `${base}/login/oauth/authorize`,
    tokenEndpoint: `${base}/login/oauth/access_token`,
    apiUrl: base,
    timeoutMs: 1000,
  }

  return {
    endpoints,
    clientID,
    clientSecret,
    tokens: () => issued,
    requests: () => requests,
    authorize(authorizationUrl, user) {
      const url = new URL(authorizationUrl)
      if (`${url.origin}${url.pathname}` !== endpoints.authorizationEndpoint)
        throw new Error("Unexpected authorization endpoint")
      const params = url.searchParams
      if (params.get("client_id") !== clientID) throw new Error("Unknown client")
      if (params.get("scope") !== "user:email") throw new Error("Unexpected scope")
      if (params.get("code_challenge_method") !== "S256") throw new Error("PKCE is required")
      const state = params.get("state")
      const challenge = params.get("code_challenge")
      const redirectUri = params.get("redirect_uri")
      if (!state || !challenge || !redirectUri) throw new Error("Incomplete authorization request")
      const code = `code-${crypto.randomUUID()}`
      codes.set(code, { challenge, redirectUri, user })
      const callback = new URL(redirectUri)
      callback.searchParams.set("code", code)
      callback.searchParams.set("state", state)
      return { callbackUrl: callback.href, params, code }
    },
    close: () => void server.stop(true),
  }
}
