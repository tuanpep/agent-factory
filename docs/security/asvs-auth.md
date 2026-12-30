# ASVS 5.0 L2 mapping: authentication, sessions, tokens and OAuth/OIDC

This document maps every Level 1 and Level 2 requirement of the OWASP Application Security Verification Standard
(ASVS) 5.0.0 in these chapters to this repository:

- V6 Authentication (`5.0/en/0x15-V6-Authentication.md`)
- V7 Session Management (`5.0/en/0x16-V7-Session-Management.md`)
- V9 Self-contained Tokens (`5.0/en/0x18-V9-Self-contained-Tokens.md`)
- V10 OAuth and OIDC (`5.0/en/0x19-V10-OAuth-and-OIDC.md`)

An L2 assessment includes all L1 and L2 requirements, so 89 requirements are mapped below. L3-only requirements are
excluded from the mapping (6.3.5-6.3.8, 6.4.5-6.4.6, 6.5.6-6.5.8, 6.6.4, 6.7.1-6.7.2, 7.5.3, 10.2.3, 10.3.5,
10.4.12-10.4.16). Enumeration behavior related to 6.3.8 is still covered by the explicit account-takeover tests below.

## Status definitions and assumptions

- **met** — a test in the repository exercises the requirement. Evidence cites the test file and test name.
- **not applicable** — the mechanism covered by the requirement is not present in this application; the reason is
  stated.
- **open** — the requirement is not met or not automatically verified. Each open row points to a numbered finding in
  [Open findings](#open-findings). Findings are written as follow-up issues with `discovered-from: agent_playground-lv6.2`.
  The Factory building phase cannot invoke `bd`, so these issues are documented here instead of being filed by this
  change.
- Assumption: the server is the authentication boundary; the Chat and Studio sites are browser clients of the same API
  and are not treated as alternative authentication pathways.
- Assumption: accounts authenticate through local email + password (cookie session for browsers, personal access token
  from `POST /api/tokens` for non-browser clients), passwordless passkeys, or OIDC single sign-on. Every route is
  classified in `apps/server/src/auth/policy.ts`; public paths are limited to login, invite/reset acceptance,
  forgot-password, public MFA/passkey/SSO routes, the OAuth connection callback, health and trigger webhooks.
- Assumption: forgot-password links, invite/reset links, TOTP and passkey MFA, OIDC single sign-on, session
  list/revocation, step-up `recent`/`admin-recent` reauthentication, persisted rate limits and auth audit are present.
  The server also acts as an OAuth 2 client for toolbox connections (authorization code + PKCE S256 and client
  credentials) and as an OIDC relying party for single sign-on. For MCP sign-in only it is also an OAuth authorization
  server and, on `/api/mcp`, a resource server. It is not an OpenID Provider.
- Assumption: the MCP sign-in rows describe `mcpServer.signIn` turned on. It is off by default, and the
  [security review](mcp-sign-in-review.md) its design requires before it is turned on is not recorded here.

## Account-takeover regression tests

All new tests are in `apps/server/test/asvs-auth.test.ts` and drive a real `Server` (memory stores, port 0) with raw
HTTP, the real `cookieJar` helper and the real `Client` from `@xone/contracts/client`. Feature-specific suites
(`auth.test.ts`, `auth-links.test.ts`, `mfa.test.ts`, `mfa-enforcement.test.ts`, `passkey.test.ts`, `sso.test.ts`,
`rate-limit.test.ts`, `audit-auth.test.ts`, `connections.test.ts`, `identity-store.test.ts`) cover the detailed flows.

| Threat | Regression test |
| --- | --- |
| Session fixation | `session fixation: login rotates a pre-set cookie session and returns no token in the body` |
| CSRF on cookie routes | `cookie-authenticated unsafe routes require an allowed Origin (CSRF), while bearer is exempt` |
| Enumeration through login messages/status | `sign-in failures are indistinguishable across unknown, wrong-password and disabled accounts` |
| Enumeration through login timing | `sign-in timing does not reveal whether an account exists (dummy hash verify)` |
| Enumeration through forgot-password | `public recovery, MFA and SSO routes fail closed and cannot link or overwrite accounts`; `forgot password always answers 200, mails only existing active accounts when a mailer is configured` (known and unknown emails both answer `200 { ok: true }` asynchronously) |
| Token leakage in responses and audit | `session tokens and credentials never leak in auth, user, error or audit responses` |
| MFA bypass through each session-creating path | `password sign-in is the only credential exchange; empty requests never create a session`, `two-step sign-in: cookie login returns a challenge, mfaVerify accepts ±1 step, rejects reuse and audits failures`, `cookie login returns a pending challenge without a session cookie; mfaVerify requires an allowed Origin and sets the cookie`, `sso: an MFA-enrolled account receives a pending challenge instead of a session and completes it with mfaVerify`, `a passkey counts as an MFA factor: password login returns a challenge that a passkey assertion satisfies` |
| OIDC unverified-email linking | `sso: refuses unverified email, disallowed domain, disabled account and disabled auto-provision`, `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`, `public recovery, MFA and SSO routes fail closed and cannot link or overwrite accounts` |
| Session token entropy and rotation | `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` |
| Session termination and revocation | `logout revokes only the current session; password change, reset and disable revoke every session`; `session management lists own sessions without tokens, revokes by opaque ID, and revokes other sessions` |
| Session idle/absolute timeouts | `sessions use Settings.Info lifetimes, slide idle expiry at most every five minutes, and reject expired sessions` |
| Step-up and MFA enforcement | `sensitive routes require a sign-in within 10 minutes and auth.reauth refreshes it`, `auth.reauth requires an MFA code when TOTP is enrolled`, `MFA enforcement blocks enrollment-scoped routes after the grace period until enrollment` |
| Password policy and exact matching | `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` |
| No password hints / KBA fields | `auth contracts contain no password hints, knowledge-based answers or stored-token fields` |

## V6 Authentication

### V6.1 Authentication documentation

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.1.1 Rate limiting, anti-automation and adaptive response are documented, configurable and prevent malicious account lockout | 1 | open | OPEN-1: persisted per-email and per-IP limits are configurable (`Settings.Info.rateLimit`), documented in `README.md` § Rate limits, and tested in `apps/server/test/rate-limit.test.ts` › `sign-in blocks per normalized email with 429 rate_limited and Retry-After` and `sign-in blocks per IP using the settings threshold across different emails`. No adaptive response exists, and a targeted attacker can still lock a known email for the block window after five failures. |
| 6.1.2 Documented context-specific password denylist | 2 | open | OPEN-2: no context-specific word list (organization, product, role or project names) exists or is applied. |
| 6.1.3 Multiple authentication pathways documented together with consistent controls | 2 | met | `README.md` § Authentication, roles and secrets documents local password, passkeys, OIDC SSO, personal access tokens and agent API keys; `apps/server/test/auth.test.ts` › `every API route has an explicit access policy` verifies the single route policy classification and `apps/server/test/mfa-enforcement.test.ts` › `sensitive routes require a sign-in within 10 minutes and auth.reauth refreshes it` verifies the shared step-up controls. |

### V6.2 Password security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.2.1 User-set passwords at least 8 characters | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (8- and 11-character inputs rejected on invite/reset/change; minimum enforced is 12) and `apps/server/test/auth-links.test.ts` › `invite links create a passwordless account, store only a hashed 48h token, and accept once`. |
| 6.2.2 Users can change their password | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, removed password grant, cookie login/origin/rotation, logout and password change`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session`. |
| 6.2.3 Password change requires current and new password | 1 | met | `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (wrong current password is 401, short new password is 400, success changes). |
| 6.2.4 Passwords checked against top 3000 passwords matching policy | 1 | open | OPEN-3: `InviteUserInput`, `PasswordInput`, `AcceptInviteInput`, `AcceptResetInput` and `NewPassword` in `packages/contracts/src/auth.ts` enforce only length 12–256; no common-password corpus is checked. |
| 6.2.5 Any password composition permitted, no character-class rules | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (all-lowercase repeated-character passwords are accepted). |
| 6.2.6 Password fields use `type=password` masking | 1 | open | OPEN-4: Studio and Chat login/recovery/security forms use Mantine `PasswordInput`, which renders a masked password field, but no automated test asserts the input type/masking. |
| 6.2.7 Paste, browser password helpers and external password managers are permitted | 1 | open | OPEN-4: the forms use appropriate `autoComplete` hints and do not intercept paste, but no automated test verifies paste/password-manager behavior. |
| 6.2.8 Password verified exactly as received, without truncation or case transformation | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (case change, leading space and one-character truncation fail); `apps/chat/modules/auth/lib.test.ts` › `trims the email and keeps the password`. |
| 6.2.9 Passwords of at least 64 characters are permitted | 2 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (64- and 128-character passwords accepted on invite/change/reset and login). |
| 6.2.10 No periodic credential rotation; password valid until compromise or user rotation | 2 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (the same password stays valid across repeated sessions and is only replaced by an explicit user change or admin reset; no expiry/rotation state exists in `packages/builder/src/identity-store.ts`). |
| 6.2.11 Documented context-specific word list prevents easy passwords | 2 | open | OPEN-2: same missing context-specific denylist as 6.1.2. |
| 6.2.12 Passwords checked against breached passwords on registration/change | 2 | open | OPEN-3: no breached-password check exists on invite acceptance, password change or admin reset. |

### V6.3 General authentication security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.3.1 Credential-stuffing/brute-force controls implemented per documentation | 1 | met | `apps/server/test/rate-limit.test.ts` covers per-email and per-IP persisted limits, configuration, `429 rate_limited` and `Retry-After`; `apps/server/test/auth.test.ts` › `disabling a user or resetting a password revokes sessions; sign-in is throttled`; `apps/server/test/asvs-auth.test.ts` › `password sign-in is the only credential exchange; empty requests never create a session` checks the shared per-email throttle. |
| 6.3.2 No default accounts (e.g., root/admin/sa) present or enabled | 1 | met | `apps/server/test/bootstrap.test.ts` › `bootstrap admin requires env on an empty store and never overwrites existing accounts` (empty store fails startup unless operator supplies credentials; no built-in account). |
| 6.3.3 MFA, or a combination of single-factor mechanisms, is required to access the application | 2 | met | TOTP and passkeys are available and `Settings.Info.mfa` can require MFA for admins and/or everyone after a grace period; `apps/server/test/mfa-enforcement.test.ts` › `MFA enforcement blocks enrollment-scoped routes after the grace period until enrollment` and `apps/server/test/mfa.test.ts` › `two-step sign-in: cookie login returns a challenge, mfaVerify accepts ±1 step, rejects reuse and audits failures`. |
| 6.3.4 No undocumented authentication pathways; controls and strength consistent | 2 | met | `apps/server/test/auth.test.ts` › `every API route has an explicit access policy` (all routes classified; public routes exactly listed); `apps/server/test/asvs-auth.test.ts` › `public recovery, MFA and SSO routes fail closed and cannot link or overwrite accounts`. |

### V6.4 Authentication factor lifecycle and recovery

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.4.1 System-generated initial passwords/activation codes are random, policy-compliant and short-lived | 1 | met | Invite links replace initial passwords: `apps/server/test/auth-links.test.ts` › `invite links create a passwordless account, store only a hashed 48h token, and accept once` verifies a random single-use token, 48-hour expiry, digest-only storage and one-time acceptance; bootstrap/admin passwords are operator-chosen and validated at 12+ characters. |
| 6.4.2 No password hints or knowledge-based authentication | 1 | met | `apps/server/test/asvs-auth.test.ts` › `auth contracts contain no password hints, knowledge-based answers or stored-token fields` (no hint/question/answer fields in `Auth.User` or credential schemas). |
| 6.4.3 Secure forgotten-password reset process that does not bypass MFA | 2 | met | `apps/server/test/auth-links.test.ts` covers admin reset links and single-use 48-hour tokens, revoking sessions/tokens; `forgot password always answers 200, mails only existing active accounts when a mailer is configured`; MFA is re-challenged at login/reset sign-in (`apps/server/test/mfa.test.ts`, `apps/server/test/sso.test.ts` › `sso: an MFA-enrolled account receives a pending challenge instead of a session and completes it with mfaVerify`). |
| 6.4.4 Lost MFA factor requires identity proofing at enrollment level | 2 | open | OPEN-5: single-use recovery codes exist (`apps/server/test/mfa.test.ts` › `recovery codes are single-use, audited, and remove only the used hash`), but there is no documented identity-proofing process or route for re-enrolling a lost factor once recovery codes are lost. |

### V6.5 General multi-factor authentication requirements

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.5.1 Lookup secrets, OOB requests/codes and TOTPs usable only once | 2 | met | `apps/server/test/mfa.test.ts` › `totp: accepts ±1 step, rejects reused codes, and builds recovery codes that match only their hash` (replay-protected TOTP steps; recovery hashes removed on use) and `two-step sign-in: cookie login returns a challenge, mfaVerify accepts ±1 step, rejects reuse and audits failures`. |
| 6.5.2 Low-entropy lookup secrets stored with approved salted password hashing | 2 | not applicable | No low-entropy lookup secrets are issued. 50-bit recovery codes are single-use and stored only as SHA-256 hashes (`apps/server/test/mfa.test.ts`); TOTP seeds are CSPRNG 160-bit secrets sealed with the keyring. |
| 6.5.3 Lookup secrets, OOB codes and TOTP seeds generated with a CSPRNG | 2 | met | `apps/server/src/auth/totp.ts` uses `randomBytes` for 160-bit TOTP secrets and recovery codes; `apps/server/test/mfa.test.ts` › `totp: accepts ±1 step, rejects reused codes, and builds recovery codes that match only their hash` checks generated secret shape and 10 recovery codes. |
| 6.5.4 Lookup secrets and OOB codes have at least 20 bits of entropy | 2 | met | Recovery codes use 10 characters from a 32-symbol alphabet (50 bits, `apps/server/src/auth/totp.ts`); no OOB codes are issued. |
| 6.5.5 OOB requests/codes and TOTPs have a defined lifetime (<=10 min / <=30 s) | 2 | met | TOTP is 30-second period with ±1 step tolerance (`apps/server/test/mfa.test.ts` › `totp: accepts ±1 step, rejects reused codes...`); pending MFA challenges last five minutes (`apps/server/test/mfa.test.ts` › `cookie login returns a pending challenge without a session cookie...`). |

### V6.6 Out-of-band authentication mechanisms

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.6.1 PSTN/SMS OTP offered only after phone validation, with stronger alternatives and risk notice | 2 | not applicable | No PSTN/SMS OTP authentication is implemented. |
| 6.6.2 OOB requests/codes/tokens bound to the original authentication request | 2 | not applicable | No out-of-band authentication is implemented. |
| 6.6.3 Code-based OOB mechanisms are rate-limited against brute force | 2 | not applicable | No code-based out-of-band authentication is implemented. |

### V6.8 Authentication with an identity provider

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.8.1 Multiple IdPs cannot spoof identities via matching user identifiers | 2 | met | External identities are unique on provider + subject (`apps/server/test/identity-store.test.ts` › `identity store links: memory > stores provider + subject links uniquely and returns them by subject`); SSO links only verified allowed-domain emails (`apps/server/test/sso.test.ts` › `sso: links a verified allowed-domain email to an existing account without changing its role`, `sso: refuses unverified email, disallowed domain, disabled account and disabled auto-provision`); duplicate local emails conflict without overwrite (`apps/server/test/asvs-auth.test.ts`). |
| 6.8.2 Digital signatures on authentication assertions are always validated | 2 | met | OIDC ID tokens are validated by `oauth4webapi` in `apps/server/src/auth/oidc.ts` (`getValidatedIdTokenClaims`); `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`. |
| 6.8.3 SAML assertions processed uniquely and only once | 2 | not applicable | No SAML integration exists. |
| 6.8.4 IdP authentication strength/method/recency verified via IdP claims | 2 | not applicable | No OIDC/IdP claims (`acr`, `amr`, `auth_time`) are consumed; local MFA enforcement covers local sessions. |

## V7 Session Management

### V7.1 Session management documentation

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.1.1 Inactivity timeout and absolute maximum lifetime documented with NIST 800-63B deviation justification | 2 | open | OPEN-10: `README.md` documents configurable `session.idleTimeoutSeconds` (24 hours) and `session.absoluteTimeoutSeconds` (7 days), tested in `apps/server/test/auth.test.ts` › `sessions use Settings.Info lifetimes, slide idle expiry at most every five minutes, and reject expired sessions`; no written NIST SP 800-63B deviation justification accompanies the chosen values. |
| 7.1.2 Documentation defines concurrent sessions allowed and behavior at the maximum | 2 | open | OPEN-6: there is no concurrent-session limit or maximum behavior; users can list and revoke sessions (`apps/server/test/auth.test.ts` › `session management lists own sessions without tokens, revokes by opaque ID, and revokes other sessions`). |
| 7.1.3 Federated SSO session systems documented with lifetime/termination coordination | 2 | open | OPEN-9: OIDC SSO creates an independent local session after code exchange (`apps/server/test/sso.test.ts`); there is no documented or implemented IdP logout/back-channel coordination. |

### V7.2 Fundamental session management security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.2.1 Session token verification performed by a trusted backend service | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, removed password grant, cookie login/origin/rotation, logout and password change`; `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (server hashes and looks up tokens in the identity store; invalid/expired tokens are 401). |
| 7.2.2 Dynamically generated session tokens, not static API secrets | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (two sign-ins produce distinct tokens; no static token exists). |
| 7.2.3 Reference tokens unique, CSPRNG-generated, at least 128 bits entropy | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (32 random bytes = 256 bits, base64url 43 chars, unique; `Session.create` uses `crypto.getRandomValues`). |
| 7.2.4 New session token generated on authentication, including reauthentication, and current token terminated | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session fixation: login rotates a pre-set cookie session and returns no token in the body` (pre-set and previous cookie sessions are deleted and replaced); `apps/server/test/auth.test.ts` › `auth: public health, protected routes, removed password grant, cookie login/origin/rotation, logout and password change`. Token issuance and passkey token sign-in create fresh independent tokens. |

### V7.3 Session timeout

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.3.1 Inactivity timeout enforcing reauthentication | 2 | met | Sessions carry `idleExpiresAt` refreshed at most every five minutes and rejected after idle expiry; `apps/server/test/auth.test.ts` › `sessions use Settings.Info lifetimes, slide idle expiry at most every five minutes, and reject expired sessions`; `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime`. |
| 7.3.2 Absolute maximum session lifetime enforcing reauthentication | 2 | met | `apps/server/test/auth.test.ts` › `expired sessions are rejected and removed`; `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (expiry exactly 7 days). |

### V7.4 Session termination

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.4.1 Logout or expiration immediately disallows further session use | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, removed password grant, cookie login/origin/rotation, logout and password change` and `expired sessions are rejected and removed`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session`. |
| 7.4.2 All active sessions terminated when account is disabled or deleted | 1 | met | `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (bearer and cookie sessions both become 401 after disable) and `apps/server/test/auth-links.test.ts` › `admin reset links set the password and revoke sessions, personal access tokens and other links`. No account-deletion route exists; disabling covers the available lifecycle action. |
| 7.4.3 Option to terminate all other active sessions after password/factor change | 2 | met | `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (password change and admin reset revoke every session, including the current one) and `session management lists own sessions without tokens, revokes by opaque ID, and revokes other sessions`. |
| 7.4.4 Every authenticated page has easy, visible logout access | 2 | open | OPEN-7: Studio has a tested account-menu logout (`apps/studio/app/(workspace)/_components/shell.test.tsx` › `shows account details, settings and logout in the account popover`), but Chat's authenticated UI still has no logout control or `auth.logout` call (only the proxy allowlist in `apps/chat/lib/api-access.ts`). |
| 7.4.5 Administrators can terminate active sessions for an individual or all users | 2 | open | OPEN-8: no admin session list/revocation route or UI exists; admins can only indirectly revoke a user's sessions by disabling the account or issuing a reset link. |

### V7.5 Defenses against session abuse

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.5.1 Full reauthentication before modifying authentication-sensitive account attributes | 2 | met | Sensitive routes require `recent`/`admin-recent` authentication within 10 minutes and answer `401 reauth_required` otherwise (`apps/server/test/mfa-enforcement.test.ts` › `sensitive routes require a sign-in within 10 minutes and auth.reauth refreshes it`, `auth.reauth requires an MFA code when TOTP is enrolled`); password changes also require the current password (`apps/server/test/asvs-auth.test.ts`). |
| 7.5.2 Users can view and, after reauthentication, terminate any/all active sessions | 2 | met | `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionID` and `POST /api/auth/sessions/revoke-others` list only the caller's own sessions with opaque IDs and revoke them (`apps/server/test/auth.test.ts` › `session management lists own sessions without tokens, revokes by opaque ID, and revokes other sessions`); Studio's Sessions page exposes the same actions. |
| 7.5.3 Further authentication before highly sensitive transactions | 3 | not applicable | Level 3 requirement, outside this L2 mapping. |

### V7.6 Federated reauthentication

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.6.1 RP/IdP session lifetime and termination behave as documented with reauthentication | 2 | open | OPEN-9: OIDC SSO is sign-in only; local session lifetime is documented, but there is no federated reauthentication or IdP-initiated logout coordination. |
| 7.6.2 Session creation requires user consent or an explicit action | 2 | met | `apps/server/test/asvs-auth.test.ts` › `password sign-in is the only credential exchange; empty requests never create a session` (only explicit credential POSTs create sessions; anonymous/failed/empty requests set no cookie or token); `apps/server/test/passkey.test.ts` › `passwordless sign-in sets a cookie or returns a token, enforces origin, rejects stale counters, and audits use`; `apps/server/test/sso.test.ts` › `sso: binds the callback to the starting browser with a single-use correlation cookie` (SSO start and callback require explicit actions). |

## V9 Self-contained Tokens

API authentication uses opaque 256-bit session reference tokens, personal access tokens, agent API keys and, on
`/api/mcp`, MCP sign-in access tokens, all checked against server-side records (see V7.2-V7.3 and V10.4). The
application does not issue self-contained tokens for API access or accept JWT/SAML bearer tokens. As an OIDC relying
party it consumes identity-provider ID tokens; those are validated by the `oauth4webapi` library before claims are read
(`apps/server/src/auth/oidc.ts`).

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 9.1.1 Self-contained tokens validated via digital signature or MAC before use | 1 | met | OIDC ID tokens are validated by `oauth4webapi` (`getValidatedIdTokenClaims`) before claims are used; `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`. API bearer tokens are opaque server-side references, not self-contained. |
| 9.1.2 Only allowlisted algorithms (never `none`) create/verify self-contained tokens | 1 | met | ID-token verification is delegated to `oauth4webapi` in `apps/server/src/auth/oidc.ts`; there is no custom JWT/JWS parsing or `none` acceptance path. |
| 9.1.3 Validation key material from trusted pre-configured sources (jku/x5u/jwk allowlist) | 1 | met | ID-token keys come from the discovered metadata of the configured provider issuer (`oauth4webapi` discovery in `apps/server/src/auth/oidc.ts`), never from token headers. |
| 9.2.1 Token validity time span (`nbf`/`exp`) enforced | 1 | met | `oauth4webapi` enforces ID-token `exp`/`nbf`; opaque session expiry and idle/absolute lifetimes are enforced separately (`apps/server/test/auth.test.ts` › `sessions use Settings.Info lifetimes, slide idle expiry at most every five minutes, and reject expired sessions`). |
| 9.2.2 Token type/purpose validated before accepting contents | 2 | met | OIDC ID tokens require expected nonce and issuer/audience (`apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`); API auth accepts only opaque credentials this server issued (sessions, `xone_pat_` tokens, agent API keys and, on `/api/mcp`, `xone_oat_` tokens), never access tokens from external providers. |
| 9.2.3 Token audience validated against a service allowlist | 2 | met | ID-token `aud` must include the configured client ID (`apps/server/src/auth/oidc.ts`; `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`). |
| 9.2.4 Shared signing key issuers use unique audience restrictions | 2 | met | Each SSO provider is configured with one issuer and client ID, and two providers configured on one issuer each validate their own client ID; no custom shared-key verifier exists. |

## V10 OAuth and OIDC

The application is an OAuth 2 client for toolbox connections (authorization code with PKCE S256 and client
credentials) and an OIDC relying party for single sign-on. For [MCP sign-in](../proposals/mcp-sign-in.md) it is also a
small OAuth authorization server and the resource server of `/api/mcp`, for public clients only and with one scope,
`mcp`. It is not an OpenID Provider. The connection design is documented in
[`docs/proposals/toolbox-v2-auth-security.md`](../proposals/toolbox-v2-auth-security.md) and tested in
`apps/server/test/connections.test.ts`; SSO is tested in `apps/server/test/sso.test.ts`.

The `oauth-store` tests run against the memory adapter, and against PostgreSQL only when `XONE_TEST_DATABASE_URL` is set
(CI sets it). The other MCP sign-in server tests cited here use memory stores.

### V10.1 Generic OAuth and OIDC security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.1.1 Tokens sent only to components that strictly need them | 2 | met | Connection access/refresh tokens are encrypted server-side and attached only at the sending edge to the scheme's exact bound host and scheme (`apps/server/test/connections.test.ts` › `authorization-code start/callback uses opaque single-use state, PKCE S256, fixed redirect URI and sealed tokens`); SSO codes and tokens stay server-side (`apps/server/test/sso.test.ts` › `sso: public provider names only, PKCE start, cached discovery, verified auto-provision and single-use state`). |
| 10.1.2 Authorization response values bound to the initiating user-agent session/transaction (state/nonce/PKCE) | 2 | met | SSO stores single-use state/nonce/PKCE with a correlation cookie (`apps/server/test/sso.test.ts` › `sso: binds the callback to the starting browser with a single-use correlation cookie`); connections store only the state hash with PKCE verifier and ten-minute expiry (`apps/server/test/connections.test.ts` › `authorization-code start/callback uses opaque single-use state, PKCE S256, fixed redirect URI and sealed tokens`). |

### V10.2 OAuth client

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.2.1 Code flow CSRF protection via PKCE or `state` | 2 | met | Both flows use PKCE S256 and single-use state with correlation/transaction binding (`apps/server/test/sso.test.ts`, `apps/server/test/connections.test.ts`). |
| 10.2.2 Multi-authorization-server mix-up defense (`iss` validation) | 2 | met | SSO checks the ID-token `iss` against the configured/discovered issuer and compares the authorization response against the provider's metadata (`apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`); connection token endpoints are fixed per auth scheme and never taken from requests. |

### V10.3 OAuth resource server

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.3.1 Resource server accepts only access tokens intended for its audience | 2 | met | An access token is accepted only when its grant's resource is this server's `/api/mcp` address (`apps/server/src/auth/middleware.ts`), and only on the three MCP routes: `apps/server/test/mcp-grant.test.ts` › `a token that does not count is refused with a challenge`, `an app token works on the MCP endpoint and nowhere else`, `no app token is accepted without a trustworthy public origin`. `/api/mcp` also accepts this server's own session bearer tokens, personal access tokens and agent API keys, which are not OAuth access tokens. |
| 10.3.2 Authorization decisions use delegated-authorization claims (`sub`, `scope`, `authorization_details`) | 2 | met | Tokens are opaque; the user and scope come from the stored grant, and the person's current role and state are applied: `apps/server/test/mcp-grant.test.ts` › `the run records the app, and the grant its use`, `another grant and another person cannot read them`. The `insufficient_scope` refusal for a grant without `mcp` has no test (the routes cannot issue such a grant). |
| 10.3.3 Unique user identified from non-reassignable claims (`iss` + `sub`) | 2 | met | The person is the local account ID stored in the grant, which is looked up by token digest: `apps/server/test/mcp-grant.test.ts` › `the run records the app, and the grant its use`; `apps/server/test/oauth-endpoints.test.ts` › `a person lists and removes their own connected apps, and an admin anyone's`. |
| 10.3.4 Resource server checks authentication strength/method/recency claims (`acr`, `amr`, `auth_time`) | 2 | not applicable | The MCP resource server demands no authentication strength, method or recency of an access token. Approval needs a recent sign-in and applies the MFA enrollment rule (`apps/server/test/oauth-endpoints.test.ts` › `approving needs a browser session, an allowed Origin, a recent sign-in and MFA where required`). The MFA enrollment gate also runs on each token call, but no test covers it with an access token. |

### V10.4 OAuth authorization server

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.4.1 Redirect URIs validated against pre-registered exact allowlist | 1 | open | OPEN-11: `https` return addresses are matched as exact strings against the client's metadata document or admin record, but a loopback `http` address may use any port (`redirectMatches` in `packages/contracts/src/oauth-client.ts`), which is not exact string comparison. `apps/server/test/oauth-client.test.ts` › `return addresses are https or this computer, where only the port may differ`; `apps/server/test/oauth-endpoints.test.ts` › `an unconfirmed client or return address is shown and never gets an address to go to`. The token request must repeat the approved address exactly: `apps/server/test/oauth-endpoints.test.ts` › `a code works once, only for what was approved, and only while it lasts`. |
| 10.4.2 Authorization codes single-use with revocation on replay | 1 | met | The first attempt uses the code up in one transaction; a second use revokes the grant and records `oauth.code_reused`: `apps/server/test/oauth-store.test.ts` › `a second use of a code ends its grant`, `two servers racing on one code: one wins, and the grant ends`; `apps/server/test/oauth-endpoints.test.ts` › `a code works once, only for what was approved, and only while it lasts`. |
| 10.4.3 Authorization codes short-lived (<=10 min for L1/L2) | 1 | met | Codes last 60 seconds (`CODE_MS` in `apps/server/src/auth/oauth.ts`): `apps/server/test/oauth-endpoints.test.ts` › `a code works once, only for what was approved, and only while it lasts`; `apps/server/test/oauth-store.test.ts` › `a wrong attempt uses the code up`. |
| 10.4.4 Only required grants allowed; implicit and password grants not used | 1 | met | Every client gets the same two grants, `authorization_code` and `refresh_token`; implicit and password are not implemented: `apps/server/test/oauth-endpoints.test.ts` › `the token and revocation endpoints answer as OAuth does`, `a faulty request from a confirmed client is answered with an OAuth error for its return address` (`password` and `response_type=token` are refused); `apps/server/test/oauth-discovery.test.ts` › `describes the authorization server`. |
| 10.4.5 Refresh token replay mitigated (sender-constrained or rotation) | 1 | met | Refresh tokens are not sender-constrained. Each is replaced on use, and a second use revokes the whole grant: `apps/server/test/oauth-endpoints.test.ts` › `a renewal keeps to its grant, and a second use of a refresh token ends it`; `apps/server/test/oauth-store.test.ts` › `renewing replaces the refresh token, and using the old one ends the grant`, `two servers racing on one refresh token: one wins, and the grant ends`. A used token is remembered until its own expiry. |
| 10.4.6 Code grant requires PKCE with S256 (not `plain`) | 2 | met | A request without an `S256` challenge is refused, and the exchange checks the verifier: `apps/server/test/oauth-endpoints.test.ts` › `a faulty request from a confirmed client is answered with an OAuth error for its return address` (missing, short and `plain`), `apps/server/test/oauth-endpoints.test.ts` › `a code works once, only for what was approved, and only while it lasts` (wrong verifier). The toolbox connection and SSO clients send PKCE S256 (`apps/server/test/connections.test.ts`, `apps/server/test/sso.test.ts`). |
| 10.4.7 Unauthenticated dynamic client registration mitigations | 2 | not applicable | No dynamic client registration endpoint exists. A client is added by an admin (`apps/server/test/oauth-client.test.ts` › `only an admin adds, lists and removes clients`) or identified by the `https` address of its metadata document, which is self-asserted: hosts are limited to an admin's list by default (`apps/server/test/oauth-client.test.ts` › `sign-in is off by default and then accepts only listed hosts`), an admin can accept any host, the consent page shows the name as unverified, and consent is asked every time. |
| 10.4.8 Refresh tokens have an absolute expiration | 2 | met | A refresh token ends after 30 unused days and never outlives its grant, which ends 90 days after consent: `apps/server/test/oauth-store.test.ts` › `a refresh token ends after 30 unused days, and nothing outlives the grant`. |
| 10.4.9 Refresh/reference access tokens revocable by the user via AS UI | 2 | met | People remove apps under Account settings, Connected apps; an admin can do so for another person after a recent sign-in: `apps/server/test/oauth-endpoints.test.ts` › `a person lists and removes their own connected apps, and an admin anyone's`; `apps/studio/app/_components/connected-apps.test.tsx` › `lists a person's apps and removes one after asking`; `apps/studio/e2e/consent.spec.ts` › `signed in: approving returns a code, and removing the app stops it`. |
| 10.4.10 Confidential client authentication on backchannel requests | 2 | not applicable | Only public clients are supported. A client that declares key or secret authentication, or sends a secret, is refused: `apps/server/test/oauth-client.test.ts` › `refuses a document with %s` (case `key authentication`); `apps/server/test/oauth-endpoints.test.ts` › `the token and revocation endpoints answer as OAuth does`. |
| 10.4.11 AS assigns only required scopes to the OAuth client | 2 | met | The only scope is `mcp`; any other is refused at authorization and renewal: `apps/server/test/oauth-endpoints.test.ts` › `a faulty request from a confirmed client is answered with an OAuth error for its return address`, `a renewal keeps to its grant, and a second use of a refresh token ends it`. `mcp` is broad by design: it runs any agent the person can run. Letting the app answer approval requests is a separate consent choice, off by default. |

### V10.5 OIDC client

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.5.1 ID Token replay mitigated via `nonce` matching | 2 | met | The SSO transaction stores a single-use nonce and passes it as `expectedNonce`; `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`. |
| 10.5.2 User uniquely identified from non-reassignable ID Token `sub` | 2 | met | External identities are unique on provider + subject and reused on later sign-ins (`apps/server/test/identity-store.test.ts`; `apps/server/test/sso.test.ts` › `sso: public provider names only, PKCE start, cached discovery, verified auto-provision and single-use state`). |
| 10.5.3 AS metadata issuer URL exactly matches pre-configured issuer | 2 | met | `Oidc.complete` compares `claims.iss` with the configured issuer and `oauth4webapi` discovery validates metadata; `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`. |
| 10.5.4 ID Token audience (`aud`) equals client_id | 2 | met | `apps/server/src/auth/oidc.ts` verifies `claims.aud` includes the configured `clientID`; `apps/server/test/sso.test.ts` › `sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts`. |
| 10.5.5 OIDC back-channel logout token verified (`logout+jwt`, `event`, no `nonce`, short expiry) | 2 | not applicable | No OIDC back-channel logout is implemented or accepted (see OPEN-9). |

### V10.6 OpenID Provider

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.6.1 OP allows only `code`, `ciba`, `id_token` or `id_token code` response modes | 2 | not applicable | The application is not an OpenID Provider. |
| 10.6.2 OP mitigates forced-logout DoS with user confirmation or logout parameters | 2 | not applicable | No OpenID Provider logout endpoint exists. |

### V10.7 Consent management

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.7.1 Authorization server ensures user consent for each authorization request | 2 | met | Each authorization request is stored for one person and session and answered once, and no earlier approval is reused: `apps/server/test/oauth-endpoints.test.ts` › `only the session that made a request can answer it, once`; `apps/studio/app/oauth/authorize/_components/consent-page.test.tsx` › `sends the raw query and asks, with approvals off`. |
| 10.7.2 Consent prompt presents sufficient and clear authorization information | 2 | open | OPEN-12: the consent page shows the app's unverified name, document host, return host, account, access and the approval choice (`apps/studio/e2e/consent.spec.ts` › `signed in: approving returns a code, and removing the app stops it`), but not how long the access lasts (up to 90 days). |
| 10.7.3 User can review, modify and revoke granted consents | 2 | open | OPEN-13: people can review and remove connected apps (see 10.4.9), but cannot modify a consent, for example withdraw only the approval permission; they must remove the app and connect it again. |

## Open findings

Each finding below is a proposed follow-up issue to be created with `discovered-from: agent_playground-lv6.2`. The
Factory building phase for this issue does not permit invoking `bd`, so they are not filed in this phase.

- **OPEN-1 — Authentication anti-automation and malicious lockout controls (6.1.1).** Document and implement adaptive
  response and prevention of targeted email lockout for `POST /api/auth/login`. Persisted per-email and per-IP rate
  limits, `Retry-After`, tests and documentation exist (`Settings.Info.rateLimit`, `apps/server/test/rate-limit.test.ts`,
  `README.md` § Rate limits), but an attacker can still lock a known email for the block window after five failures.
- **OPEN-2 — Context-specific password denylist (6.1.2, 6.2.11).** Document a context-specific word list (organization,
  product, role, project names) and reject matching passwords on invite acceptance/change/reset with tests.
- **OPEN-3 — Common and breached password checks (6.2.4, 6.2.12).** Check passwords on invite acceptance, password
  change and admin reset against at least the top-3000 common passwords matching the policy and a breached password
  corpus, with tests.
- **OPEN-4 — UI password-field regression tests (6.2.6, 6.2.7).** Add UI tests asserting login, recovery and
  security/user-management password inputs render masked (`type=password`), autocomplete hints are present, and
  paste/password-manager input is not blocked.
- **OPEN-5 — Lost MFA factor identity proofing (6.4.4).** Recovering an account after both TOTP/passkey and recovery
  codes are lost currently has no documented identity-proofing process or admin route; add one with audit and tests.
- **OPEN-6 — Concurrent session limit and behavior (7.1.2).** Define or enforce how many parallel sessions one account
  may have and document what happens at the limit.
- **OPEN-7 — Visible logout on every authenticated Chat page (7.4.4).** Chat's authenticated UI has no logout control;
  add one that calls `auth.logout` and clears client state, with a UI test. Studio already has a tested logout control
  in the account popover.
- **OPEN-8 — Admin active-session management (7.4.5).** Add admin APIs/UI to list and terminate active sessions for an
  individual user or all users, with authorization and revocation tests.
- **OPEN-9 — Federated SSO session lifecycle and logout coordination (7.1.3, 7.6.1).** Document local session
  lifetime after OIDC SSO sign-in and coordinate termination/reauthentication with the identity provider (for example
  back-channel logout or a documented RP-initiated flow), with tests.
- **OPEN-10 — NIST inactivity timeout justification (7.1.1).** The configurable 24-hour idle and 7-day absolute
  session lifetimes are documented and tested, but the deviation from NIST SP 800-63B reauthentication guidance lacks
  a written justification.
- **OPEN-11 — Loopback return address ports (10.4.1).** A loopback `http` return address matches on any port, as RFC 8252
  asks for native apps. Either a reviewer accepts this deviation from ASVS exact string comparison, or it is changed.
- **OPEN-12 — Consent lifetime (10.7.2).** Show on the consent page how long the access lasts, with a UI test.
- **OPEN-13 — Changing a consent (10.7.3).** Let a person change what a connected app may do, at least withdraw the
  approval permission, without removing it; with audit and tests.
