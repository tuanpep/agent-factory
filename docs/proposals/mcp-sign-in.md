# MCP sign-in: security design

Status: approved on 2026-12-29, with the defaults below. The sign-in server is built; the security review asked for at the end is still
required. It covers Linear AGE-32 and governs
AGE-40, 48, 49, 56, 57 and 60. It builds on [open standards](open-standards.md) and the current
[route policy](../../apps/server/src/auth/policy.ts).

## Goal

A person gives an MCP client the address `https://<studio host>/api/mcp`. The client opens a browser, the person signs
in as usual, sees who is asking, and approves. The client then holds access to that endpoint and nothing else, and the
person can end it at any time.

Not in scope: tokens for the rest of the API, for A2A or for agent keys; OpenID Connect and ID tokens; client secrets;
dynamic client registration; the implicit, password, device and client credentials flows; clients running in a web page
on another origin.

## Decisions

| #   | Decision                                                                                        | Why                                                                                      |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Run a small authorization server inside the existing server, for `/api/mcp` only                | Reuses accounts, SSO, passkeys and MFA; self-hosted installs need no other service       |
| 2   | Tokens are opaque random values looked up on every request, not JWTs                            | Removing access works at once, on every replica, and there are no signing keys to manage |
| 3   | All addresses come from `XONE_PUBLIC_ORIGIN`                                                    | Request headers can be forged, and clients compare these addresses exactly               |
| 4   | The authorization endpoint is a Studio page. The server is first called by a signed-in person   | An anonymous visitor cannot fill the database or make the server fetch an address        |
| 5   | Consent is asked every time a client starts the flow                                            | No remembered approval that another program could ride on                                |
| 6   | An app cannot answer approval requests unless the person allows it on the consent page          | Otherwise the app that starts a run could approve that run's own tool calls              |
| 7   | Sign-in is off until an admin turns it on, and then accepts only listed client hosts by default | A new way into the platform should be a choice                                           |

## Parts and addresses

`O` is the origin of `XONE_PUBLIC_ORIGIN`. It must be the **Studio** origin, because Studio serves the consent page and
forwards `/api/*`. Chat answers `/api/mcp` with 404 and stays that way.

| What                                     | Address                                                             | Served by   | Access                         |
| ---------------------------------------- | ------------------------------------------------------------------- | ----------- | ------------------------------ |
| Resource identifier                      | `O/api/mcp`                                                         | server      | Bearer token                   |
| Issuer                                   | `O`, with no trailing slash                                         |             |                                |
| Protected resource metadata (RFC 9728)   | `O/.well-known/oauth-protected-resource/api/mcp`, and the root form | server      | public                         |
| Authorization server metadata (RFC 8414) | `O/.well-known/oauth-authorization-server`                          | server      | public                         |
| Authorization endpoint                   | `O/oauth/authorize`                                                 | Studio page | signs the person in            |
| Check a request                          | `POST O/api/oauth/requests`                                         | server      | cookie session                 |
| Approve or deny                          | `POST O/api/oauth/requests/:requestID/decision`                     | server      | cookie session, recent sign-in |
| Token endpoint                           | `POST O/api/oauth/token`                                            | server      | public                         |
| Revocation endpoint (RFC 7009)           | `POST O/api/oauth/revoke`                                           | server      | public                         |
| Connected apps                           | `GET O/api/oauth/grants`, `DELETE O/api/oauth/grants/:grantID`      | server      | own grants; admins, all grants |

Sign-in counts as available only when `mcpServer.enabled` and the new sign-in setting are both on, and
`XONE_PUBLIC_ORIGIN` is a valid `https` origin (`http` is accepted only for a loopback host, for development). Otherwise
the metadata answers 404, 401 answers carry no pointer to it, and everything behaves as it does today.

`/.well-known/*` does not reach the server now. Studio forwards exactly these three paths, and its `proxy.ts` applies
the same `Host` check to them as to `/api`. Caddy already sends other paths to Studio, so it needs no change. The routes
go into `Api.routes`: a path the policy does not know passes the middleware unchecked, so it must not be left out.

## The flow

1. The client calls `/api/mcp` without a token. The 401 carries
   `WWW-Authenticate: Bearer resource_metadata="O/.well-known/oauth-protected-resource/api/mcp", scope="mcp"`.
2. The client reads both metadata documents and opens `O/oauth/authorize?...` in the browser.
3. If the person is signed out, Studio sends them to `/login` and back to the same address.
4. The page posts the raw query string to `/api/oauth/requests`. The server parses and checks it, loads the client, and
   stores the request for 10 minutes, tied to this person and this browser session. It answers with what the page shows.
5. The person approves or denies. The server uses up the stored request, and on approval creates a code valid for 60
   seconds. It answers with the address to go to, carrying `code` or `error=access_denied`, plus `state` and `iss`.
6. The page sends the browser there from script. A form post would be blocked by the page's `form-action 'self'`.
7. The client exchanges the code, with its PKCE verifier, for an access token and a refresh token.

### Checking a request

These problems are shown on the page and **never** redirect, because the return address is not yet trusted: a repeated
parameter, an unknown or refused client, a client document that cannot be read, a missing `redirect_uri` or one that
does not match.

Once the client and return address are confirmed, other problems go back to the client as OAuth errors:

- `response_type` is not `code`: `unsupported_response_type`
- `code_challenge` is missing or malformed, or `code_challenge_method` is not exactly `S256`: `invalid_request`
- `resource` is missing or is not ours: `invalid_target`
- `scope` contains anything except `mcp`: `invalid_scope`. A missing scope means `mcp`.

The page shows the error first and lets the person continue; a request nobody approved should not bounce a browser on
its own.

`resource` is compared after normal URL parsing, which lowercases the scheme and host. A query string is ignored,
because people configure addresses such as `/api/mcp?session=true`. The stored value is always `O/api/mcp`. Any other
path is refused.

### Return addresses

- `https`, matched as an exact string; or `http` to `127.0.0.1`, `[::1]` or `localhost`, where only the port may differ
  from the registered address, since native apps pick a free one.
- No user information, no fragment, no wildcard. Schemes such as `myapp://` are refused: any program can claim one, and
  the MCP specification allows only `localhost` or HTTPS.

### Consent page

It shows the client's name marked as unverified, the host of its metadata document, the **host it returns to**, the
signed-in account, and what access means: this app can run any agent you can run and read the results, and those runs
can use the accounts and tools your runs use. A return address on this computer adds a warning, because any local
program could be asking.

- The decision needs a browser cookie session, an allowed `Origin` and a sign-in within the last 10 minutes. A personal
  access token, bearer session, agent key or MCP token can never approve.
- Allow and deny have equal weight, and nothing is preselected.
- "Let this app answer approval requests for me" is a separate choice, off by default.
- The client's logo is neither shown nor fetched. Its name is cut to 80 characters, with control and direction-changing
  characters removed.
- The page keeps the current `frame-ancestors 'none'` and nonce policy.

## Clients

**By metadata document.** A `client_id` that is an `https` URL is fetched with `HttpRequest.send`, which checks every
address, refuses private ranges and connects only to the addresses it checked.

- The URL needs a path, and must not have user information, a fragment, a query or dot segments.
- No redirects, no retries, 5 second timeout, 10 KB limit, status exactly 200, JSON content type. The operator's
  approved internal hosts do **not** apply here.
- `client_id` inside must equal the URL exactly. `client_name` and `redirect_uris` are required.
- `token_endpoint_auth_method` must be `none` or absent. A client that declares key-based authentication is refused with
  a clear message, not quietly treated as weaker than it claims. AGE-60 checks whether widely used clients need it.
- Kept in memory for the time the response allows, between 5 minutes and 24 hours; failures for 1 minute. At most 10
  uncached fetches per person in 10 minutes.

**Added by an admin.** A record with a name and return addresses gets an ID starting `ocl_`. It has no secret.

**Which clients are accepted.** New settings under `mcpServer.signIn`: `enabled` (default off), `clients` (`listed` or
`any`, default `listed`) and `allowedHosts`, exact host names of metadata documents. Admin-added clients are always
accepted. The check runs at authorization, at token exchange, at every refresh and on every request with an access token,
against the stored settings, so turning sign-in off, removing a host or an admin-added client, or going from `any` to
`listed` is seen on the next call by every replica. An open stream follows at its next grant check. The grant is refused,
not revoked: accepting the client again brings back what has not expired. An admin can also remove existing grants at
once, which is final.

**No dynamic registration.** It is deprecated, and an open registration route accepts data from anyone. If a client
people need supports nothing else, an admin adds it by hand.

## Tokens and records

| Item                  | Prefix                       | Lifetime                             | Use                               |
| --------------------- | ---------------------------- | ------------------------------------ | --------------------------------- |
| Authorization request | `oar_` (an ID, not a secret) | 10 minutes                           | Once, by the session that made it |
| Authorization code    | `xone_oac_`                  | 60 seconds                           | Once                              |
| Access token          | `xone_oat_`                  | 1 hour                               | `/api/mcp` only                   |
| Refresh token         | `xone_ort_`                  | 30 days unused, never past the grant | Once, then replaced               |
| Grant                 | `ogr_` (an ID)               | 90 days, then sign in again          | Holds the tokens together         |

Codes and tokens are 32 random bytes. Only their SHA-256 digest is stored, as for sessions today. Digests are enough
because the values cannot be guessed.

A **grant** records the person, client ID, client name and return host as shown at consent, resource, scope, whether the
app may answer approvals, and when it was created, last used, expires and was revoked. Every token belongs to one grant.
Two devices using the same client have two grants, and Studio groups them.

Records live in `IdentityStore`, not a new store. Disabling a person, changing or resetting a password already revokes
their sessions and personal tokens in **one transaction**, and grants must join it. `liveIdentity` in
`apps/server/src/server.ts` lists each store method by hand, so new ones are added there too.

### Exchanging and renewing

- Using up a code or refresh token is one atomic database step, in the same transaction that stores the new tokens. Two
  replicas cannot both succeed.
- A code is used up by the first attempt, even a wrong one. The client, exact return address, PKCE verifier and
  `resource` must then all match what was approved.
- A second use of a code revokes the grant it created. A second use of a refresh token revokes its grant. Both are
  recorded. A used value is remembered until its own expiry, so that reuse can be told from nonsense.
- This is strict on purpose: a client that loses the answer to a renewal must sign in again. AGE-60 measures how often
  real clients hit this before we consider a grace period.
- `resource` may be left out when exchanging or renewing, and the approved value is used. If present it must match.
  Scope cannot grow.
- Every renewal checks that the person is active, the grant is live and the client is still accepted.
- Answers carry `Cache-Control: no-store` and OAuth error bodies, not our envelope.

Revocation ends the whole grant, whichever token is sent, and answers 200 for unknown tokens too.

### Using an access token

The middleware recognizes `xone_oat_` before any other lookup and never falls through to session or agent key handling.
It loads the token, grant and person together, then applies the current role, disabled state and MFA enrollment rule.

- Accepted only on `mcp.post`, `mcp.stream` and `mcp.remove`, by a new `MCP_TOKEN_ROUTES` list. Anywhere else the answer
  is 403, whatever the route's policy.
- Never counts as a recent sign-in. Service accounts are refused.
- Refused while sign-in is off or the grant's client is no longer accepted (see [Clients](#clients)).
- Expired, revoked or unknown: 401 with `error="invalid_token"`, so the client renews. Too little scope: 403 with
  `error="insufficient_scope"`.
- Tokens in a query string or body are not read.

Personal access tokens and agent keys keep working on `/api/mcp`. The specification says a server must accept only
tokens meant for it; both are issued by us, for our own API, and checked in our own records, and no outside token is
accepted. Studio should stop suggesting broad personal tokens for MCP clients once sign-in works.

## Changes needed in the MCP endpoint

Reading `apps/server/src/mcp/server.ts` against this design shows four things that must change:

1. **Ownership follows the credential's digest.** Sessions and waiting calls belong to `credential:<hash>`. An access
   token changes every hour, so a client would lose its session, and any waiting question, at each renewal. For these
   tokens the owner must be `grant:<grantID>`.
2. **An MCP session keeps the person as they were when it opened.** `open()` gives the caller to `mcpServer()` once, and
   later requests reuse it. A demoted admin keeps the old role in that session. The caller must come from the current
   request. This affects personal tokens today.
3. **An open stream outlives its token.** `GET /api/mcp` is checked only when it starts. A stream must close when its
   grant ends, by checking again at least once a minute.
4. **A connected app can approve for the person.** An elicitation answer is trusted as the person's own, including
   `always` with `remember`. For these tokens, approvals are refused as unattended unless the person allowed them at
   consent, and even then only `once` or `reject` is offered. Questions from `ask_user` still go to the client.

Runs started this way record the grant and client in `Run.Origin`, so history shows which app started them.

These tokens cannot open `/api/runs/...`, so their file links are MCP resources (`xone://artifacts/<artifactID>`) that
the client fetches with `resources/read` on `/api/mcp`. A grant reads only files written by runs it started, while the
person may still read the run, up to 10 MiB each; anything else is "not found". The web address stays in the link's
description for the person.

## Threats

| Threat                                                 | Defense                                                                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Stolen authorization code                              | PKCE `S256` required; 60 seconds; single use; bound to client and return address; replay ends the grant              |
| Open redirect through our address                      | Exact return addresses; no redirect before the client is confirmed; none without a person acting                     |
| Another app pretending to be a known one               | Identity is the document's host, shown on the page; name marked unverified; hosts limited by default                 |
| Local program using a known client's ID                | Cannot be fully prevented for public clients; loopback warning, consent every time, visible list of apps             |
| Consent phishing: a victim is sent to our real page    | Page names the app, the return host and the access; listed hosts by default; easy removal                            |
| Attacker's own approval link opened by a victim        | The stored request belongs to the session that made it; the client checks `state` and PKCE                           |
| Cross-site request approves                            | Cookie is `SameSite=Lax`; allowed `Origin`; request ID bound to the session; page cannot be framed                   |
| Code sent to the wrong server (mix-up)                 | `iss` on every answer, errors included, and advertised in metadata                                                   |
| Server made to fetch internal addresses                | Signed-in people only; pinned address checks; HTTPS; no redirects; no internal approvals; size, time and rate limits |
| Stolen access token                                    | One hour; one endpoint; removable at once; cannot approve tools unless allowed; no step-up routes                    |
| Stolen refresh token                                   | Rotation; reuse ends the grant; 30 and 90 day limits; only digests stored                                            |
| Token for another service used here, or ours elsewhere | `resource` checked and stored; opaque tokens mean nothing elsewhere; ours are never passed to tools                  |
| Database read by an attacker                           | Digests only; no signing key or client secret exists to steal                                                        |
| Person leaves or loses a role                          | Read on every request; grants revoked with sessions in the same transaction                                          |
| Flooding the public token route                        | Constant-size lookups; limits by grant for a real token, by client ID for failing calls                              |
| Malicious connected app                                | It can run the person's agents and read answers. Agent permissions, guardrails and approvals still apply             |

**Accepted risks.** An approved app sees everything the person's agents return to it. Anyone holding a live access token
can use it for up to an hour, because tokens are not tied to a device. A compromised server or public origin defeats all
of this.

Behind the sites, every request can appear to come from the site's own address unless the trusted proxy setting is on,
so limits must not rely on the address alone: one client could block everyone.

## Audit

New identity events: `oauth.granted`, `oauth.denied`, `oauth.revoked` (by whom, or why), `oauth.code_reused` and
`oauth.refresh_reused`. Each has the person, grant, client ID and host. Ordinary renewals only update "last used"; an
event for every hour of every client would bury the rest. Codes, tokens, digests, `state` and PKCE values are never
recorded or logged, and request logs omit the query of `/oauth/authorize`.

Admins export these events with the rest of the auth audit at `GET /api/audit/auth`. The export reads them from the
account log, where the store writes each one in the transaction that changed the connection, so nothing is copied.

## What else must change

- **SSO sign-in forgets where the person was going.** `POST /api/auth/sso/start` takes only a provider, and Studio sends
  no `next`. A signed-out SSO user would lose the request and land on the home page. The return path must be kept in the
  server's sign-in transaction and checked as `safeNext` checks it.
- **Confirming identity is remembered by one server only.** `noteAuthenticated` keeps the time in process memory, so
  with several replicas a person who just confirmed can be asked again when they press Allow. The time must be stored
  with the session.
- [ASVS mapping](../security/asvs-auth.md): rows 10.4.1 to 10.4.11 say "not applicable" because we are not an
  authorization server. They become real requirements with tests.
- Dependencies: none new. `oauth4webapi` stays a client library, used here only in tests; importing it there needs an
  addition to the import rule in `AGENTS.md`.

## Specification checklist

From [MCP 2026-07-28 authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization),
server-side requirements only.

| Requirement                                                | Level             | Here                                                 |
| ---------------------------------------------------------- | ----------------- | ---------------------------------------------------- |
| Protected resource metadata with `authorization_servers`   | MUST              | Yes                                                  |
| Point to it by header or well-known address                | MUST              | Both                                                 |
| `scope` in the 401 challenge                               | SHOULD            | Yes, `mcp`                                           |
| OAuth 2.1 authorization server                             | MUST              | Code flow with PKCE                                  |
| Authorization server metadata (RFC 8414 or OpenID)         | MUST              | RFC 8414                                             |
| `code_challenge_methods_supported` present                 | MUST              | `["S256"]`                                           |
| Client ID metadata documents, advertised                   | SHOULD            | Yes                                                  |
| Document `client_id` equals its address; structure checked | MUST              | Yes                                                  |
| Exact return addresses; HTTPS or localhost only            | MUST              | Yes                                                  |
| Return host clearly shown                                  | MUST              | Yes                                                  |
| Extra warning for localhost                                | SHOULD            | Yes                                                  |
| `iss` in answers, advertised if sent                       | SHOULD, then MUST | Yes                                                  |
| Tokens issued for this server only; no passthrough         | MUST              | Yes; see personal tokens above                       |
| 401 for invalid or expired tokens                          | MUST              | Yes                                                  |
| 403 with `insufficient_scope`                              | SHOULD            | Yes                                                  |
| Short access tokens; refresh rotation for public clients   | SHOULD; MUST      | 1 hour; yes                                          |
| `offline_access` not advertised by the resource            | SHOULD NOT        | Not advertised                                       |
| All endpoints over HTTPS                                   | MUST              | Sign-in is unavailable otherwise, except on loopback |

## Tests that must exist before it can be turned on

- The whole flow with `oauth4webapi` and with the MCP client, against a real server and PostgreSQL.
- Each refusal in "Checking a request", showing which ones do not redirect.
- Two servers racing on one code, and on one refresh token: one wins, and the grant ends.
- An access token against every entry in `Api.routes`: only the three MCP routes accept it.
- Disable, delete, demote, password change, password reset, grant removal and host removal, each seen on the next call.
- Session and waiting question survive a renewal; an open stream closes after removal.
- An app without permission cannot approve a tool call by any answer, and no app can send `always`.
- Metadata unchanged under forged `Host`, `X-Forwarded-Host` and `X-Forwarded-Proto`.
- Client documents at private, loopback and link-local addresses, and a name whose address changes between checks.
- No code or token in logs, events or audit records, checked with known values.

## Order of work

1. AGE-40: records, token recognition, the four endpoint changes.
2. AGE-49: clients and settings.
3. AGE-48: request, decision, token and revocation routes.
4. AGE-56: consent page, connected apps, and the SSO return path.
5. AGE-57: metadata, challenges and forwarding. Last, so nothing is announced before it works.
6. AGE-60: real clients, documentation, ASVS rows.

Everything stays behind the setting, which is off by default.

## Settled at approval

1. **Lifetimes:** access tokens 1 hour, refresh tokens 30 days unused, grants 90 days in all.
2. **Client hosts:** listed only by default. An admin can choose `any`.
3. **Approvals:** an app may answer them only if the person allows it on the consent page. Off by default.

Still required: a security review of the code, by someone other than its author, before the setting can be turned on.
