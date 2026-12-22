# Toolbox v2 phase 5: connections, OAuth and per-user auth security

Status: decided security design for phase 5, 2026-12-19. Phase 5 child issues must follow this document. It
builds on `phase4-auth-security.md` (accounts, route policy, secret keyring, scoped redaction) and on section 4.3 of
`toolbox-v2.md` (auth schemes, connections, per-user runs). It replaces only the version-owner credential binding for
new auth schemes and connections; migrated legacy credentials keep the phase 4 rules (see Migration). This is the
security design, not a claim that every follow-up shipped. For current routes and policy see
[Connections and OAuth](../../README.md#connections-and-oauth) and [route policy](../../apps/server/src/auth/policy.ts).

## Boundary and threat model

A toolbox version declares *requirements*: which auth scheme a source needs, where the secret or token goes, and which
exact host may receive it. It never contains a secret name tied to a person, a secret value, a token, or an OAuth client
secret. A **connection** holds the values for one auth scheme of one toolbox version's toolbox, owned by one user
(`personal`) or by the org (`shared`, admin-managed).

What this protects against:

- A malicious or careless toolbox definition, contributor change request, manifest or import sending a credential or
  token to a host other than the one the scheme binds, or reading another user's or the org's connection.
- A tool argument, model reply, redirect, preview, event, error or stored record leaking a token, refresh token, client
  secret or authorization code, or poisoning redaction with a value it chose.
- Database files, backups and SQL read access without the keyring reading OAuth tokens or client secrets at rest.
- CSRF, DNS rebinding, login CSRF and OAuth authorization-code interception against the connection and OAuth routes.
- A background or scheduled run silently acting as a user who is not present, or pausing forever waiting for a
  connection nobody can authorize.

What it does not protect against (inherited from phase 4, not a multi-tenant process boundary): a compromised server
process decrypts values for tool execution and redaction; an attacker holding both the database and the keyring; a
compromised OAuth provider or resource server; rollback or replay of an older ciphertext row; an operator changing
`XONE_ALLOWED_HOSTS` or the deployment origin. Encryption at rest is a defense for storage, not for a running process.

## Auth schemes: requirements only, exact host binding

An auth scheme in a published version is declarative and contains no values:

- `id` is unique within the toolbox and immutable for the life of the toolbox; connections bind to it.
- `type` is `apiKey`, `bearer`, `basic` or `oauth2`; `apiKey` uses `in: header | query` and `name`; `bearer` and `basic`
  are header-based. Only the declared location is allowed.
- `hosts` lists exact hostnames (lowercase, no wildcard, no suffix or subdomain matching; an explicit port, when
  present, must match). The scheme also records its transport scheme (`https` required except an explicitly approved
  internal `http` development target). A request receives the credential only when its URL matches the bound host and
  scheme exactly.
- `oauth2` uses `flow: authorizationCode | clientCredentials`. `authorizationUrl` and `tokenUrl` are absolute `https`
  URLs with no userinfo, query or fragment; they are fixed fields of the scheme, not supplied by the model, arguments,
  agent or connection request. `scopes` is the complete requested scope list; no dynamic scopes.
- `bind` (operation v2) may not name a credential header or credential query parameter, and model arguments cannot
  supply, override or remove an auth parameter. Auth parameters are injected only at the sending edge.
- Validate the scheme once at the boundary that owns it (toolbox draft/spec validation and publish) and pass typed
  values inward. A scheme change (type, location, name, hosts, transport scheme, flow, URLs, scopes) is a major bump and
  a reviewable diff; publish and change-request review must show it.
- Query-placed tokens are allowed only when the API requires them. They are more likely to appear in URLs, errors and
  logs, so they must still be redacted on every path. Header placement is the default.

## Connections: ownership, binding and lifecycle

- A connection satisfies one auth scheme (`toolboxID`, `authSchemeID`) of one toolbox. It is either `personal` (owned
  by one user; only that user and admins may see its metadata, create it, re-authorize it or delete it) or `shared`
  (org-owned; only admins may create, edit, re-authorize, delete or choose it). A contributor can never create a shared
  connection or attach another user's personal connection to anything.
- Shared OAuth client registrations (client ID, encrypted client secret, registered redirect URI) are org-managed and
  admin-only. They never live in a toolbox version and are never editable by a contributor. Personal authorization-code
  connections reference the org client registration and hold only that user's tokens and consent state.
- Connections API responses and metadata are write-only for secrets and tokens: they may return connection ID, owner,
  toolbox, scheme, status (`needs_authorization`, `authorized`), scopes, timestamps and token expiry, never an access
  token, refresh token, client secret, authorization code or PKCE verifier. Trying to read a value is a route that does
  not exist.
- A connection records a **scheme fingerprint**: toolbox ID, scheme ID, auth type, bound hosts/scheme, OAuth flow,
  authorization/token URLs, scopes and client registration ID. Resolution at call time re-computes the fingerprint from
  the pinned version's scheme and refuses on mismatch with `needs_authorization` / a clear error; it never reuses an old
  token on a changed host, token URL, scope set or client. This is what stops a new major version or a fork from
  redirecting an existing connection's token to a different destination.
- Deleting a user (disabled accounts or deletion per admin policy), disabling a connection or deleting tokens fails
  future calls closed. Disabling a user or deleting a connection must invalidate that user's personal connections; no
  fallback to another user's connection exists. Refreshed tokens are written back atomically with an optimistic
  revision/compare-and-swap so concurrent processes cannot overwrite a newer refresh token with an older one.
- No connection resolves environment variables or `${env:NAME}`: only admin/legacy toolboxes keep environment fallback
  for migrated credentials. OAuth client secrets and tokens are stored through the keyring, never from env.

## OAuth 2

### Authorization code (personal, and shared when a user consent is wanted)

- Only the authorization-code flow may be used for personal connections; `clientCredentials` represents the client,
  not a user, so it is allowed only for `shared` connections. Reject a personal connection or a per-user agent mode on a
  `clientCredentials` scheme.
- Authorization-code connections require **PKCE with `S256`** (mandatory, not optional). The server generates a fresh
  random `state` and `code_verifier` per attempt, sends `code_challenge = base64url(SHA-256(verifier))` with
  `code_challenge_method=S256`, and exchanges the code server-side directly with `tokenUrl` using the verifier.
- `state` is a 32-byte random opaque value, base64url encoded. It contains no user, toolbox, scheme or URL data. The
  pending record stores only a SHA-256 hash of the state together with the initiating user, connection/toolbox/scheme
  fingerprint, exact redirect URI, the encrypted `code_verifier`, and a short expiry (about 10 minutes). It is
  single-use: the callback consumes it atomically (delete/compare-and-set) and rejects unknown, expired, replayed or
  mismatched states with one generic error. The callback derives the owning user from the pending record, never from
  the callback's cookie session, and never trusts a `Connection` ID or user ID from the query.
- `redirect_uri` is a fixed server-owned route built from the configured server origin, not from request `Host` or
  `Origin`. Start requires an authenticated session (or bearer client), the allowed `Host`, and for cookie auth an
  allowed `Origin` on the unsafe start request (POST that returns the authorization URL or redirects). Do not start on
  a bare GET that CSRF could trigger. The callback route is `public` in `apps/server/src/auth/policy.ts` only because
  the provider redirects the browser without our cookie; its protection is the single-use state + PKCE, and it performs
  no action for an unknown state. Callback responses use `Cache-Control: no-store`, a fixed same-origin result page
  (never an attacker-controlled redirect target), and do not echo `error_description` unescaped.
- Do not log callback query strings, authorization codes, tokens or token responses. Authorization headers for the
  token exchange go only to the exact `tokenUrl` host; never follow a redirect on the token endpoint (refuse instead of
  forwarding client credentials or a code), and enforce the same egress rules as outbound API calls (HTTPS,
  operator-approved internal hosts only, no arbitrary destinations). The `authorizationUrl` and `tokenUrl` hosts are
  validated against this rule when the auth scheme is saved, not only at runtime.
- The authorization response is consumed server-side: validate `state`, exchange the code with `tokenUrl`, validate the
  token response shape (`access_token`, allowed `token_type`, `expires_in`, optional `refresh_token`), encrypt and
  store tokens, then mark the connection `authorized`. A code is one-time and is never stored, logged or placed in a
  run event. On provider denial or failure, mark the pending attempt failed and leave any existing connection unchanged.

### Client credentials (shared only)

No redirect, state, PKCE or user consent. The admin-managed shared connection exchanges client ID and encrypted client
secret at `tokenUrl` through the same strict token-endpoint transport, stores the access token encrypted, and refreshes
it at the sending edge when expired. Missing secret/keyring or a provider error fails the call closed with a clear
error; it never tries the environment or another connection.

## Tokens at rest and the existing keyring

- Reuse the phase 4 keyring exactly: `XONE_SECRET_KEYS` (`id:base64key`, 32-byte keys) and `XONE_SECRET_KEY_ACTIVE`
  name the keys, apps validate them at startup, and malformed configuration fails startup. `@xone/builder` receives the
  keyring from the app and never reads the environment itself.
- New ciphertext fields (access token, refresh token, OAuth client secret, pending PKCE verifier) use AES-256-GCM with a
  fresh 12-byte random nonce per write, 128-bit tag, and AAD bound to their location, for example
  `xone:connection:v1:<connectionID>:<ownerID>:<field>` (and a distinct AAD for pending OAuth attempts). The stored
  record carries key ID, algorithm, nonce and ciphertext only; moving a ciphertext between connections, owners, fields
  or a pending attempt fails authentication. Expiry, scopes, status and the scheme fingerprint are metadata and contain
  no secret value.
- If the keyring is unset, connection/oauth writes, token exchange completion and token refresh that would store a value
  are refused with a clear error; nothing falls back to plaintext or environment storage. Existing connections fail
  closed when their key ID is unavailable. Decryption never tries a different key ID and never logs ciphertext details
  beyond a safe error message.
- Rotation follows phase 4: add a new key and make it active, re-authorize or re-save affected connections so new
  writes use it, then remove an old key only after no connection or pending record references its key ID. Phase 5 has no
  automatic re-wrap job or rotation UI; that is a documented limitation, not a silent fallback.

## Refresh at the sending edge

- Resolve credentials and refresh tokens at the edge that sends the request: the tool execution path that builds the
  outbound request immediately before `HttpRequest.send`. Never refresh in the browser, the model loop, a pre-run
  background job or an agent. The tools layer receives a token/auth resolver port from `@xone/builder` (the same
  direction as `resolveSecret`); product connection logic stays in the builder, and `@xone/tools` knows no product.
- On each call, check token expiry with a small skew. If expired or expiring, refresh against `tokenUrl` through the
  safe token endpoint transport, then persist the new tokens (including a rotated refresh token) before sending the
  API request. A refresh is single-flight per connection: concurrent calls in one process share one refresh promise,
  and the store's compare-and-swap/revision prevents a stale write from overwriting a newer refresh token across
  processes. If a second process loses a refresh-token rotation race and the provider answers `invalid_grant`, reload
  the stored tokens once and use the newer access token rather than failing the call.
- Never replay an operation that may already have had a side effect after a failed auth retry. Proactive refresh on
  expiry covers the normal case; a `401` may trigger one refresh-and-retry only for read/idempotent GET requests. Write
  and destructive requests fail with a clear auth error instead of being sent twice; the next allowed call refreshes.
  Each refresh attempt is bounded (one exchange, short timeout, no token-endpoint redirects), and its errors are
  redacted.
- Classify refresh failure: a provider-rejected refresh (`invalid_grant`, revoked token) marks the connection
  `needs_authorization` and clears the stored token material; a transient network/timeout failure leaves tokens intact
  and fails the call without discarding a still-valid connection. Either way the tool call fails closed, no request to
  the API host is sent with a stale/unknown token, and no fallback connection is tried.
- Token material is added to the redaction values for that call and that run before it can reach any output, error,
  event, preview, checkpoint, review note or audit export. The connection/token resolver's `values()` includes every
  resolved token value for the run context (scoped to the connections the run actually resolved, never another user's
  tokens), and previews show only `${secret:...}` placeholders for auth headers/query values. Redaction never rewrites
  object keys; token/secret values are validated against the phase 4 secret-value rules and must not be trivial strings
  that would poison redaction.

## Per-user runs and runs without an interactive user (open question 3 decided)

Decision: **a per-user scheme in a run without an interactive user fails with a clear error unless the agent explicitly
allows the shared connection.** This is recorded as decided in `toolbox-v2.md` section 10.

Agent auth modes per scheme:

- `shared`: every run resolves the org shared connection. Missing, needs-authorization or failed refresh fails the call
  closed; never falls back to personal.
- `per-user`: an interactive run resolves the personal connection of the signed-in user who started the run. If it is
  missing or `needs_authorization`, the run pauses before sending with a `connection.required` event (new contracts
  event type, handled in `apps/chat/modules/agent/lib/run-state.ts` with a "Connect <toolbox>" card) and resumes when
  that user connects; the wait uses the same timeout, cancel and resume rules as a permission ask, survives process
  resume, and only the run's user or an admin may act on it. A rejected/timed-out connect ask turns the tool call into
  a clear error and sends nothing. Emit at most one pending connect ask per run per toolbox/scheme so a model cannot
  loop the run into asks.
- `per-user` with an explicit shared allowance (`allowShared: true`, admin-controlled agent configuration and shown in
  Studio): an interactive run still uses and, when missing, asks for the user's personal connection; the shared
  connection is the fallback only for a run without an interactive user (see below). This keeps an interactive run
  from silently switching identity.

What counts as an interactive user:

- A run is interactive only when it has a signed-in initiating user (`Run.Info.userID`, carried by subagent runs from
  their parent) **and** it can pause for and receive a user answer (a Chat or interactive API run). Runs without a
  user (legacy unowned runs, system work), and background/scheduled/webhook/trigger runs, are non-interactive even if
  a trigger records a `runAs` identity; a run record must carry enough origin/interactivity information to tell these
  apart. Checking only whether `userID` is present is not sufficient and would let a scheduled run hang or act as that
  user without consent.
- In a non-interactive run, `per-user` never resolves a personal connection and never pauses. Without
  `allowShared`, the tool call fails before any outbound request with a clear, redacted error naming the toolbox and
  scheme and saying the agent must use `shared` or explicitly allow the shared connection; the run continues with the
  error as the tool result (it is not a silent success and not a crash loop). With `allowShared: true`, resolve the org
  shared connection; if that is missing or needs re-authorization, fail closed with a clear error (still no pause, no
  personal lookup).
- A subagent run inherits the parent's user and interactivity. If a connect-required pause arises under a subagent and
  the engine cannot surface a pause on the parent/root run, the subagent tool call fails clearly instead of waiting or
  falling back.

## Contributor isolation

- Toolbox versions, manifests, exports, diffs, review notes, test records and agent specs contain auth scheme
  declarations and mode names only; no secret names tied to people, secret values, tokens, client secrets or
  connection IDs for personal connections. A connection satisfies one scheme of one toolbox; a fork or another toolbox
  cannot reuse a connection or shared token even with the same host or scheme ID.
- Personal connections resolve only from the run's actor user and only that user's connections. Per-user resolution
  never accepts a connection ID, user ID or token from model output, tool arguments, the manifest, a published version
  or a change request. Contributors cannot read, list metadata of, test with or reference another user's personal
  connection or the org shared connection.
- Change-request checks and saved tests resolve only the author's personal connection or a recorded fixture; a shared
  connection is used only when an admin runs the check/test. Live OAuth tests never return or store tokens in test
  records, previews, review notes or events. Approving a change request that changes an auth scheme triggers the
  fingerprint rule above: existing connections are not reused across changed hosts/URLs/scopes/client until
  re-authorized, and the diff shows the scheme change.
- A contributor cannot define an auth scheme whose `authorizationUrl`, `tokenUrl` or `hosts` point to an unapproved or
  internal destination (token-endpoint SSRF) or to an arbitrary third-party host in order to capture a user's or org's
  token. Internal destinations require the existing operator-approved internal host policy; token and authorization
  URLs are validated at save/publish with that policy and are never negotiated from a manifest by a contributor
  without review.
- Scoped redaction stays scoped: a user's connection token values are included only in that user's/run's context and
  connection endpoints/events for that connection, never in another user's events, specs, previews or audit export.
  Contributors cannot corrupt redaction with their own token values because token values follow the phase 4
  secret-value constraints and each run's known-secret set is built from its pinned versions and its actor's resolved
  connections.

## Origin, Host and route policy

- The existing `Host` allowlist (`XONE_ALLOWED_HOSTS` through `Hosts` in `@xone/contracts/hosts`) still runs before
  every API route, including connection and OAuth routes. The existing server-side `Origin` CSRF check applies to every
  unsafe cookie-authenticated method, including connection create/update/delete, OAuth start and admin shared setup;
  bearer clients are exempt because they do not rely on ambient cookies.
- Every new route in `Api.routes` is classified in `apps/server/src/auth/policy.ts` and covered by the route-matrix
  test (default deny). Personal connection routes are `authenticated` with self-only resource checks in
  `@xone/builder/src/access.ts`; shared connections and OAuth client configuration are `admin`. The OAuth callback is
  the only `public` connection route and is protected by state + PKCE as above; it has no cookie-authenticated side
  effects and derives its user from the pending state record. Its response never includes tokens or redirects to a
  caller-supplied URL. Chat/Studio proxies and `apps/chat/lib/api-access.ts` list every new route Chat calls, or Chat
  answers 404.
- Cookies and sessions do not change: OAuth tokens never enter browser storage, cookies, URLs or model prompts. The
  browser only sees the authorization URL/redirect to the provider and the fixed result page; the server exchanges and
  stores everything. Redirects on the authorization URL are the browser's to the provider's exact host; our own server
  never performs an HTTP redirect to a user-supplied URL.
- Exact host binding is enforced again at send time, not trusted from the definition: the resolved auth value is
  attached only after the built URL matches the scheme's bound host/transport scheme; redirects that leave the source
  origin are refused by the existing `checkHop` rule, and no auth header or query value is copied across origins. The
  token endpoint refuses all redirects and uses the shared HTTP transport's egress policy, timeout, byte cap and
  address pinning.

## Requirements the phase 5 child issues must carry

These are easy to miss from the phase 5 overview; each child issue should include the ones it touches:

1. **Contracts first:** auth scheme and connection shapes, `AgentSpec.ToolboxRef.auth` modes (including the explicit
   `allowShared` form), connection metadata/status, a `connection.required` run event, new ID prefixes in `Id.prefixes`,
   and handling of the new event in `apps/chat/modules/agent/lib/run-state.ts`. Any route change also goes into
   `Api.routes` and `apps/server/src/auth/policy.ts`, plus `apps/chat/lib/api-access.ts` when Chat calls it.
2. **Run origin/interactivity:** record whether a run has an interactive signed-in user that can answer a pause (not
   just an optional `userID`), inherit it for subagents, and define trigger/background runs as non-interactive. Without
   this the "no interactive user" decision cannot be implemented correctly.
3. **Route and access checks:** admin-only OAuth client/shared connection management, self-only personal connection
   routes, public callback limited to state + PKCE, and the route-matrix test updated. Sites keep `Host`/`Origin`
   behavior and Chat proxies list its routes.
4. **Connection fingerprint and re-authorization:** persist the scheme fingerprint and refuse reuse after any host,
   transport scheme, flow, URL, scope or client change, a fork, or a new major version. Existing connections are not
   silently rebound.
5. **Keyring-only token storage:** encrypted access/refresh tokens, client secrets and pending PKCE verifiers using
   the phase 4 keyring (`XONE_SECRET_KEYS`/`XONE_SECRET_KEY_ACTIVE`) with per-record/per-field AAD, fresh nonces, key
   IDs, refusal without a keyring, no env/plaintext fallback, and a new step at the end of the store's `STEPS` rather
   than editing a shipped step.
6. **OAuth hardening:** mandatory PKCE S256, opaque single-use expiring state stored hashed, exact server-owned
   `redirect_uri` from configured origin, server-side code exchange, strict HTTPS token/authorization URLs with egress
   checks and no token-endpoint redirects, fixed same-origin callback result, no code/token/query logging, client
   credentials shared-only and authorization-code personal/shared-only, and org-managed admin-only OAuth client
   registration.
7. **Refresh at the sending edge:** token resolver port from builder into tools, proactive refresh with skew,
   single-flight + store compare-and-swap/rotation handling, persist before send, at most one read/idempotent retry on
   401 and no replay of write/destructive calls, clear classification of revoked vs transient failure, and no auth
   fallback connection.
8. **Redaction of every token path:** resolved access/refresh tokens, client secrets, codes and verifiers must be
   included in per-call/per-run redaction for results, errors, events, previews, checkpoints, review notes, test
   records and audit exports; connection APIs and OAuth responses/tests never return token values. Preview shows only
   placeholders for auth parameters.
9. **Per-user mode and connect event:** pause interactive runs before the first call with a single `connection.required`
   pause/per-scheme, same timeout/cancel/resume and actor authorization as permissions; fail closed with a clear error
   for non-interactive runs without `allowShared: true`; interactive runs still ask for their own connection even when
   `allowShared` is set; shared mode never looks at personal connections; missing shared always fails closed.
10. **Contributor isolation tests:** a contributor cannot reference another user's personal connection or shared
    connection, change-request checks resolve only the author's connection/fixture, a scheme URL/host cannot target an
    unapproved or internal destination, a fork/change cannot reuse an old token or capture an org token, and a
    contributor's token values cannot appear in or corrupt another user's events, previews or exports.
11. **Documentation and migration:** update README and `toolbox-v2.md` only where they describe behavior, migrate
    existing source `credentials[]` to schemes plus `shared` connections as phase 4 rules require, and add the new
    security doc to the child issue's references so reviewers check it. No new adapter or store schema step may edit
    an existing `STEPS` entry.

## Migrations and tests

- New persistence lives in a new step appended to each affected store's `STEPS` (never edit a shipped step), following
  the existing memory/PostgreSQL contract suites. Connection rows belong with secrets/identity ownership, not in the
  toolbox version snapshot; tokens and client secrets use the keyring ciphertext columns, metadata and fingerprints are
  plain.
- Server tests cover the route-policy matrix for every new route (including HEAD), unauthorized/role/ownership denials,
  Origin CSRF on connection and OAuth start routes, callback state replay/expiry/mismatch/unknown, PKCE verifier and
  exact redirect URI, open-redirect and token-endpoint-redirect refusal, egress refusal for internal/unapproved token
  URLs, state/PKCE encryption at rest, keyring-missing refusal and AAD cross-record/cross-field failure, OAuth token
  redaction across events/errors/previews/audit, per-user connect pause/timeout/resume/actor checks, non-interactive run
  fail and `allowShared` shared fallback/missing-shared failure, trigger/background non-interactive behavior, and
  cross-user isolation of connections and tokens. Builder/contracts tests cover scheme validation, fingerprint
  mismatch, connection store CAS/rotation, scoped redaction including tokens, and migration. Chat unit tests cover the
  connect event fold, card, auth-mode UI and route access. A test must fail without the phase 5 change; PostgreSQL
  suites run when `XONE_TEST_DATABASE_URL` is set and the memory adapters always run.

## Honest limitations and follow-ups

- This is still a single-tenant, process-local security model: decrypted tokens are held in memory during calls, the
  keyring and encryption do not protect a compromised process, and connection/secret cache invalidation across
  multiple server processes needs the shared invalidation or restart rule from phase 4. Token refresh uses
  compare-and-swap, but process-local single-flight is not a distributed lock.
- There is no automatic re-encryption/rotation job for connection tokens and no UI for OAuth client rotation or
  connection key migration; re-authorize/re-save is required when rotating keys.
- Provider-specific quirks (non-Bearer token types, OIDC id-token derivation, device flow, dynamic client registration,
  provider revocation calls) are not in phase 5. Only authorization-code with PKCE and client-credentials are supported;
  unsupported flows fail validation rather than falling back.
- Per-user connection selection uses the run's actor and interactivity, not per-tool impersonation; toolboxes can still
  expose the same API under multiple prefixes, and shared connections are org-wide by design. There is no separate
  per-team connection scope in phase 5.
- Audit records cover tool calls and connection/oauth state changes without including token values; a separate
  production audit index for connection administration remains future work, like the phase 4 audit index.
