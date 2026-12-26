import { createHash } from "node:crypto"

export interface GithubProfile {
  id: number
  login: string
  name?: string
  emails: { email: string; primary?: boolean; verified: boolean }[]
}

export interface StartedAuthorization {
  callbackUrl: string
  params: URLSearchParams
  code: string
}

interface PendingCode {
  challenge: string
  redirectUri: string
  profile: GithubProfile
}

export interface GithubIdp {
  issuer: string
  clientID: string
  clientSecret: string
  tokenRequests: () => URLSearchParams[]
  emailRequests: () => string[]
  authorize(authorizationUrl: string, profile: GithubProfile): StartedAuthorization
  close(): void
}

/** Minimal GitHub OAuth server for tests: authorize, PKCE token exchange, user and verified emails. */
export function startGithubIdp(options: { clientID: string; clientSecret: string }): GithubIdp {
  const { clientID, clientSecret } = options
  const codes = new Map<string, PendingCode>()
  const tokens = new Map<string, GithubProfile>()
  const tokenRequests: URLSearchParams[] = []
  const emailRequests: string[] = []
  let issuer = ""

  async function token(request: Request) {
    const params = new URLSearchParams(await request.text())
    tokenRequests.push(params)
    // GitHub answers refused grants with HTTP 200 and an `error` field when Accept asks for JSON.
    if (params.get("client_id") !== clientID || params.get("client_secret") !== clientSecret)
      return Response.json({ error: "incorrect_client_credentials" })
    const pending = codes.get(params.get("code") ?? "")
    if (!pending) return Response.json({ error: "bad_verification_code" })
    codes.delete(params.get("code") ?? "")
    if (params.get("redirect_uri") !== pending.redirectUri) return Response.json({ error: "redirect_uri_mismatch" })
    const verifier = params.get("code_verifier") ?? ""
    const challenge = createHash("sha256").update(verifier).digest("base64url")
    if (challenge !== pending.challenge) return Response.json({ error: "bad_verification_code" })
    const access = `gho_${crypto.randomUUID()}`
    tokens.set(access, pending.profile)
    if (request.headers.get("accept")?.includes("application/json"))
      return Response.json({ access_token: access, token_type: "bearer", scope: "read:user,user:email" })
    return new Response(
      new URLSearchParams({ access_token: access, token_type: "bearer", scope: "read:user,user:email" }).toString(),
      { headers: { "content-type": "application/x-www-form-urlencoded" } },
    )
  }

  function profileOf(request: Request) {
    const header = request.headers.get("authorization") ?? ""
    const access = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : ""
    return tokens.get(access)
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/login/oauth/access_token" && request.method === "POST") return token(request)
      if (url.pathname === "/user") {
        const profile = profileOf(request)
        if (!profile) return new Response("unauthorized", { status: 401 })
        return Response.json({ id: profile.id, login: profile.login, name: profile.name ?? null })
      }
      if (url.pathname === "/user/emails") {
        emailRequests.push(url.href)
        const profile = profileOf(request)
        if (!profile) return new Response("unauthorized", { status: 401 })
        return Response.json(
          profile.emails.map((entry) => ({
            email: entry.email,
            primary: entry.primary === true,
            verified: entry.verified,
            visibility: entry.primary ? "public" : null,
          })),
        )
      }
      return new Response("not found", { status: 404 })
    },
  })
  issuer = `http://127.0.0.1:${server.port}`

  return {
    get issuer() {
      return issuer
    },
    clientID,
    clientSecret,
    tokenRequests: () => tokenRequests,
    emailRequests: () => emailRequests,
    authorize(authorizationUrl, profile) {
      const url = new URL(authorizationUrl)
      if (`${url.origin}${url.pathname}` !== `${issuer}/login/oauth/authorize`)
        throw new Error("Unexpected authorization endpoint")
      const params = url.searchParams
      const state = params.get("state") ?? ""
      const challenge = params.get("code_challenge") ?? ""
      const redirectUri = params.get("redirect_uri") ?? ""
      const code = `code-${crypto.randomUUID()}`
      codes.set(code, { challenge, redirectUri, profile })
      const callback = new URL(redirectUri)
      callback.searchParams.set("code", code)
      callback.searchParams.set("state", state)
      return { callbackUrl: callback.href, params, code }
    },
    close: () => void server.stop(true),
  }
}
