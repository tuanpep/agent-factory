export interface IdpClaims {
  subject: string
  email?: string
  emailVerified?: boolean | string
  name?: string
  /** Google Workspace hosted domain. */
  hd?: string
  /** Overrides for negative protocol tests. */
  issuer?: string
  audience?: string
  nonce?: string
}

export interface StartedAuthorization {
  callbackUrl: string
  params: URLSearchParams
  code: string
}

interface PendingCode {
  nonce: string
  challenge: string
  redirectUri: string
  claims: IdpClaims
}

export interface Idp {
  issuer: string
  clientID: string
  clientSecret: string
  discoveryRequests: () => number
  tokenRequests: () => URLSearchParams[]
  authorize(authorizationUrl: string, claims: IdpClaims): StartedAuthorization
  close(): void
}

/** Minimal real OIDC authorization server for tests: discovery, authorization codes, PKCE and token exchange. */
export function startIdp(options: { clientID: string; clientSecret: string }): Idp {
  const { clientID, clientSecret } = options
  const codes = new Map<string, PendingCode>()
  const tokenRequests: URLSearchParams[] = []
  let discoveryRequests = 0
  let issuer = ""

  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")

  async function token(request: Request) {
    const authorization = request.headers.get("authorization") ?? ""
    const credentials = authorization.startsWith("Basic ")
      ? Buffer.from(authorization.slice("Basic ".length), "base64").toString()
      : ""
    const separator = credentials.indexOf(":")
    const basicID = separator < 0 ? "" : decodeURIComponent(credentials.slice(0, separator))
    const basicSecret = separator < 0 ? "" : decodeURIComponent(credentials.slice(separator + 1))
    if (basicID !== clientID || basicSecret !== clientSecret)
      return Response.json({ error: "invalid_client" }, { status: 401 })
    const body = new URLSearchParams(await request.text())
    tokenRequests.push(body)
    if (body.get("grant_type") !== "authorization_code")
      return Response.json({ error: "invalid_grant" }, { status: 400 })
    const code = body.get("code")
    const pending = code ? codes.get(code) : undefined
    if (!code || !pending) return Response.json({ error: "invalid_grant" }, { status: 400 })
    codes.delete(code)
    if (body.get("redirect_uri") !== pending.redirectUri)
      return Response.json({ error: "invalid_grant" }, { status: 400 })
    const verifier = body.get("code_verifier") ?? ""
    const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url")
    if (!verifier || challenge !== pending.challenge) return Response.json({ error: "invalid_grant" }, { status: 400 })
    const now = Math.floor(Date.now() / 1000)
    const claims: Record<string, unknown> = {
      iss: pending.claims.issuer ?? issuer,
      aud: pending.claims.audience ?? clientID,
      sub: pending.claims.subject,
      iat: now,
      exp: now + 300,
      nonce: pending.claims.nonce ?? pending.nonce,
    }
    if (pending.claims.email !== undefined) claims.email = pending.claims.email
    if (pending.claims.emailVerified !== undefined) claims.email_verified = pending.claims.emailVerified
    if (pending.claims.name !== undefined) claims.name = pending.claims.name
    if (pending.claims.hd !== undefined) claims.hd = pending.claims.hd
    const idToken = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}.signature`
    return Response.json({ access_token: "access-token", token_type: "Bearer", expires_in: 3600, id_token: idToken })
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/.well-known/openid-configuration") {
        discoveryRequests += 1
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          id_token_signing_alg_values_supported: ["RS256"],
        })
      }
      if (url.pathname === "/token" && request.method === "POST") return token(request)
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
    discoveryRequests: () => discoveryRequests,
    tokenRequests: () => tokenRequests,
    authorize(authorizationUrl, claims) {
      const url = new URL(authorizationUrl)
      if (`${url.origin}${url.pathname}` !== `${issuer}/authorize`) throw new Error("Unexpected authorization endpoint")
      const params = url.searchParams
      const state = params.get("state") ?? ""
      const nonce = params.get("nonce") ?? ""
      const challenge = params.get("code_challenge") ?? ""
      const redirectUri = params.get("redirect_uri") ?? ""
      const code = `code-${crypto.randomUUID()}`
      codes.set(code, { nonce, challenge, redirectUri, claims })
      const callback = new URL(redirectUri)
      callback.searchParams.set("code", code)
      callback.searchParams.set("state", state)
      return { callbackUrl: callback.href, params, code }
    },
    close: () => void server.stop(true),
  }
}
