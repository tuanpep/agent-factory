export interface IdpClaims {
  subject: string
  email?: string
  emailVerified?: boolean | string
  name?: string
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

export interface TokenCall {
  authorization: string | null
  body: URLSearchParams
}

interface PendingCode {
  nonce: string
  challenge: string
  redirectUri: string
  claims: IdpClaims
}

export interface IdpOptions {
  clientID: string
  clientSecret: string
  /** When set, discovery advertises these token endpoint authentication methods. */
  authMethods?: string[]
  /**
   * Compare HTTP Basic credentials without undoing RFC 6749 form-urlencoded escaping.
   * Google behaves this way, so `%2D` / `%2E` in the client ID fail as `invalid_client`.
   */
  literalBasic?: boolean
  /** Advertise and send the RFC 9207 `iss` callback parameter, as Google does. */
  includeIss?: boolean
  /** A fixed port, for a browser test that configures the issuer from another process. */
  port?: number
  /** Sign this person in as soon as a browser reaches the authorization endpoint. */
  signsIn?: IdpClaims
}

export interface Idp {
  issuer: string
  clientID: string
  clientSecret: string
  discoveryRequests: () => number
  tokenRequests: () => URLSearchParams[]
  tokenCalls: () => TokenCall[]
  authorize(authorizationUrl: string, claims: IdpClaims): StartedAuthorization
  close(): void
}

/** Minimal real OIDC authorization server for tests: discovery, authorization codes, PKCE and token exchange. */
export function startIdp(options: IdpOptions): Idp {
  const { clientID, clientSecret } = options
  const codes = new Map<string, PendingCode>()
  const tokenRequests: URLSearchParams[] = []
  const tokenCalls: TokenCall[] = []
  let discoveryRequests = 0
  let issuer = ""

  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")

  function basicCredentials(authorization: string) {
    if (!authorization.startsWith("Basic ")) return { id: "", secret: "" }
    const decoded = Buffer.from(authorization.slice("Basic ".length), "base64").toString()
    const separator = decoded.indexOf(":")
    if (separator < 0) return { id: "", secret: "" }
    const id = decoded.slice(0, separator)
    const secret = decoded.slice(separator + 1)
    if (options.literalBasic) return { id, secret }
    return { id: decodeURIComponent(id), secret: decodeURIComponent(secret) }
  }

  async function token(request: Request) {
    const authorization = request.headers.get("authorization")
    const body = new URLSearchParams(await request.text())
    tokenCalls.push({ authorization, body })
    const basic = basicCredentials(authorization ?? "")
    const postedID = body.get("client_id")
    const postedSecret = body.get("client_secret")
    const basicOK = basic.id === clientID && basic.secret === clientSecret
    const postOK = postedID === clientID && postedSecret === clientSecret
    if (!basicOK && !postOK) return Response.json({ error: "invalid_client" }, { status: 401 })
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
    const idToken = `${encode({ alg: "RS256", typ: "JWT" })}.${encode(claims)}.signature`
    return Response.json({ access_token: "access-token", token_type: "Bearer", expires_in: 3600, id_token: idToken })
  }

  function authorize(authorizationUrl: string, claims: IdpClaims): StartedAuthorization {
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
    if (options.includeIss) callback.searchParams.set("iss", issuer)
    return { callbackUrl: callback.href, params, code }
  }

  const server = Bun.serve({
    port: options.port ?? 0,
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
          ...(options.authMethods ? { token_endpoint_auth_methods_supported: options.authMethods } : {}),
          ...(options.includeIss ? { authorization_response_iss_parameter_supported: true } : {}),
        })
      }
      if (url.pathname === "/token" && request.method === "POST") return token(request)
      if (url.pathname === "/authorize" && options.signsIn)
        return Response.redirect(authorize(request.url, options.signsIn).callbackUrl, 302)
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
    tokenCalls: () => tokenCalls,
    authorize,
    close: () => void server.stop(true),
  }
}
