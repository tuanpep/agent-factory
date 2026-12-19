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
- Assumption: local accounts use one authentication pathway (email + password), delivered to browsers through a
  cookie session and to non-browser clients through a bearer session. Both `POST /api/auth/login` and
  `POST /api/auth/token` share `signIn` in `apps/server/src/handlers/auth.ts`.
- Assumption: there is no self-service registration, forgot-password flow, MFA, OAuth/OIDC client/server, SAML or
  identity-provider integration in this checkout. Features that do not exist are mapped either not applicable (the
  mechanism is not used) or open (a required baseline capability such as MFA is missing).

## Account-takeover regression tests

All new tests are in `apps/server/test/asvs-auth.test.ts` and drive a real `Server` (memory stores, port 0) with raw
HTTP, the real `CookieJar` helper and the real `Client` from `@xone/contracts/client`.

| Threat | Regression test |
| --- | --- |
| Session fixation | `session fixation: login rotates a pre-set cookie session and returns no token in the body` |
| CSRF on cookie routes | `cookie-authenticated unsafe routes require an allowed Origin (CSRF), while bearer is exempt` |
| Enumeration through login messages/status | `sign-in failures are indistinguishable across unknown, wrong-password and disabled accounts` |
| Enumeration through login timing | `sign-in timing does not reveal whether an account exists (dummy hash verify)` |
| Enumeration through forgot-password | `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts` (no forgot-password/recovery endpoint; known and unknown emails both answer the same 404 and create no session) |
| Token leakage in responses and audit | `session tokens and credentials never leak in auth, user, error or audit responses` |
| MFA bypass through each session-creating path | `both session-creating paths share sign-in controls and no request without credentials creates a session` (login and token share credential, disabled-account, generic-error and throttle checks; public session routes are asserted to be exactly login and token; MFA itself is OPEN-5) |
| OIDC unverified-email linking | `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts` (no OIDC/OAuth callback routes, no account linking/auto-provisioning, duplicate email conflict leaves the existing password hash unchanged) |
| Session token entropy and rotation | `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` |
| Session termination and revocation | `logout revokes only the current session; password change, reset and disable revoke every session` |
| Password policy and exact matching | `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` |
| No password hints / KBA fields | `auth contracts contain no password hints, knowledge-based answers or stored-token fields` |

## V6 Authentication

### V6.1 Authentication documentation

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.1.1 Rate limiting, anti-automation and adaptive response are documented, configurable and prevent malicious account lockout | 1 | open | OPEN-1: `docs/proposals/phase4-auth-security.md` documents the in-memory per-email throttle, but not anti-automation/adaptive response or lockout prevention. `apps/server/src/auth/throttle.ts` blocks any email after 5 failures, so an attacker can lock out a known user. `apps/server/test/auth.test.ts` › `disabling a user or resetting a password revokes sessions; sign-in is throttled` shows the current lockout behavior. |
| 6.1.2 Documented context-specific password denylist | 2 | open | OPEN-2: no context-specific word list (organization, product, role or project names) exists or is applied. |
| 6.1.3 Multiple authentication pathways documented together with consistent controls | 2 | not applicable | Only one authentication pathway exists (local email + password). Cookie and bearer routes share `signIn`; `apps/server/test/asvs-auth.test.ts` › `both session-creating paths share sign-in controls and no request without credentials creates a session` verifies the shared controls. |

### V6.2 Password security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.2.1 User-set passwords at least 8 characters | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (8- and 11-character inputs rejected on create/reset/change; minimum enforced is 12) and `apps/server/test/auth.test.ts` › `admin users: create/list/update/reset, unique email, no hashes and self-lockout protection`. |
| 6.2.2 Users can change their password | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, token, cookie login/origin/rotation, logout and password change`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session`. |
| 6.2.3 Password change requires current and new password | 1 | met | `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (wrong current password is 401, short new password is 400, success changes). |
| 6.2.4 Passwords checked against top 3000 passwords matching policy | 1 | open | OPEN-3: `CreateUserInput`, `PasswordInput` and `ResetPasswordInput` in `packages/contracts/src/auth.ts` enforce only minimum length; no common-password corpus is checked. |
| 6.2.5 Any password composition permitted, no character-class rules | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (all-lowercase repeated-character passwords are accepted). |
| 6.2.6 Password fields use `type=password` masking | 1 | open | OPEN-4: Studio and Chat login forms and Studio user creation use Mantine `PasswordInput` (`apps/studio/app/login/_components/login-page.tsx`, `apps/chat/modules/auth/login-page.tsx`, `apps/studio/app/(workspace)/users/_components/user-form-page.tsx`), which renders a masked password field, but no automated test asserts the input type/masking. |
| 6.2.7 Paste, browser password helpers and external password managers are permitted | 1 | open | OPEN-4: the forms use `autoComplete="current-password"` / `"new-password"` and do not intercept paste, but no automated test verifies paste/password-manager behavior. |
| 6.2.8 Password verified exactly as received, without truncation or case transformation | 1 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (case change, leading space and one-character truncation fail); `apps/chat/modules/auth/lib.test.ts` › `trims the email and keeps the password`. |
| 6.2.9 Passwords of at least 64 characters are permitted | 2 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (64- and 128-character passwords accepted on create/change/reset and login). |
| 6.2.10 No periodic credential rotation; password valid until compromise or user rotation | 2 | met | `apps/server/test/asvs-auth.test.ts` › `password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords` (the same password stays valid across repeated sessions and is only replaced by an explicit user change/admin reset; there is no expiry/rotation state in `packages/builder/src/identity-store.ts`). |
| 6.2.11 Documented context-specific word list prevents easy passwords | 2 | open | OPEN-2: same missing context-specific denylist as 6.1.2. |
| 6.2.12 Passwords checked against breached passwords on registration/change | 2 | open | OPEN-3: no breached-password check exists on user creation, password change or admin reset. |

### V6.3 General authentication security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.3.1 Credential-stuffing/brute-force controls implemented per documentation | 1 | met | `apps/server/test/auth.test.ts` › `disabling a user or resetting a password revokes sessions; sign-in is throttled` and `sign-in throttle prunes expired entries and caps its map`; `apps/server/test/asvs-auth.test.ts` › `both session-creating paths share sign-in controls and no request without credentials creates a session` (shared per-email throttle blocks after 5 failures on both routes, ignores forwarding headers). |
| 6.3.2 No default accounts (e.g., root/admin/sa) present or enabled | 1 | met | `apps/server/test/bootstrap.test.ts` › `bootstrap admin requires env on an empty store and never overwrites existing accounts` (empty store fails startup unless operator supplies credentials; no built-in account). |
| 6.3.3 MFA, or a combination of single-factor mechanisms, is required to access the application | 2 | open | OPEN-5: authentication is password-only on both `POST /api/auth/login` and `POST /api/auth/token`; no second factor is implemented. `apps/server/test/asvs-auth.test.ts` › `both session-creating paths share sign-in controls and no request without credentials creates a session` guards the current shared path and public route set. |
| 6.3.4 No undocumented authentication pathways; controls and strength consistent | 2 | met | `apps/server/test/auth.test.ts` › `every API route has an explicit access policy` (all routes classified; only `health.get`, `auth.login`, `auth.token` public); `apps/server/test/asvs-auth.test.ts` › `both session-creating paths share sign-in controls and no request without credentials creates a session` and `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts`. |

### V6.4 Authentication factor lifecycle and recovery

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.4.1 System-generated initial passwords/activation codes are random, policy-compliant and short-lived | 1 | not applicable | No system-generated initial passwords or activation codes exist. Bootstrap and admin-created accounts use operator/admin-chosen passwords validated by `CreateUserInput` (minimum 12 characters); no activation-code flow exists. |
| 6.4.2 No password hints or knowledge-based authentication | 1 | met | `apps/server/test/asvs-auth.test.ts` › `auth contracts contain no password hints, knowledge-based answers or stored-token fields` (no hint/question/answer fields in `Auth.User` or credential schemas). |
| 6.4.3 Secure forgotten-password reset process that does not bypass MFA | 2 | met | Admin-only reset and self-service change: `apps/server/test/auth.test.ts` › `admin users: create/list/update/reset, unique email, no hashes and self-lockout protection`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (reset requires admin, revokes all sessions, returns no password). `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts` shows there is no public forgot-password endpoint to enumerate or bypass MFA. No MFA is currently enabled (OPEN-5); if added it must not be bypassed by reset. |
| 6.4.4 Lost MFA factor requires identity proofing at enrollment level | 2 | not applicable | No MFA factors are enrolled or recovered (see OPEN-5). |

### V6.5 General multi-factor authentication requirements

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.5.1 Lookup secrets, OOB requests/codes and TOTPs usable only once | 2 | not applicable | No lookup secrets, out-of-band authentication or TOTP are implemented. |
| 6.5.2 Low-entropy lookup secrets stored with approved salted password hashing | 2 | not applicable | No lookup secrets are implemented. |
| 6.5.3 Lookup secrets, OOB codes and TOTP seeds generated with a CSPRNG | 2 | not applicable | No lookup secrets, OOB codes or TOTP seeds are implemented. |
| 6.5.4 Lookup secrets and OOB codes have at least 20 bits of entropy | 2 | not applicable | No lookup secrets or OOB codes are implemented. |
| 6.5.5 OOB requests/codes and TOTPs have a defined lifetime (<=10 min / <=30 s) | 2 | not applicable | No OOB or TOTP authentication is implemented. |

### V6.6 Out-of-band authentication mechanisms

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.6.1 PSTN/SMS OTP offered only after phone validation, with stronger alternatives and risk notice | 2 | not applicable | No PSTN/SMS OTP authentication is implemented. |
| 6.6.2 OOB requests/codes/tokens bound to the original authentication request | 2 | not applicable | No out-of-band authentication is implemented. |
| 6.6.3 Code-based OOB mechanisms are rate-limited against brute force | 2 | not applicable | No code-based out-of-band authentication is implemented. |

### V6.8 Authentication with an identity provider

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 6.8.1 Multiple IdPs cannot spoof identities via matching user identifiers | 2 | not applicable | No identity providers or federated login are supported. `apps/server/test/asvs-auth.test.ts` › `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts` verifies no OIDC/OAuth callback routes and that duplicate emails cannot link/overwrite accounts. |
| 6.8.2 Digital signatures on authentication assertions are always validated | 2 | not applicable | No JWT/SAML/IdP assertions are accepted. |
| 6.8.3 SAML assertions processed uniquely and only once | 2 | not applicable | No SAML integration exists. |
| 6.8.4 IdP authentication strength/method/recency verified via IdP claims | 2 | not applicable | No OIDC/IdP claims (`acr`, `amr`, `auth_time`) are consumed. |

## V7 Session Management

### V7.1 Session management documentation

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.1.1 Inactivity timeout and absolute maximum lifetime documented with NIST 800-63B deviation justification | 2 | open | OPEN-6: `docs/proposals/phase4-auth-security.md` and `README.md` document the seven-day absolute expiry, but there is no inactivity timeout and no justification for deviating from NIST 800-63B reauthentication. |
| 7.1.2 Documentation defines concurrent sessions allowed and behavior at the maximum | 2 | open | OPEN-7: no concurrent-session limit or maximum behavior is documented or enforced. `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` shows multiple concurrent sessions are accepted. |
| 7.1.3 Federated SSO session systems documented with lifetime/termination coordination | 2 | not applicable | No federated identity/SSO session management exists. |

### V7.2 Fundamental session management security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.2.1 Session token verification performed by a trusted backend service | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, token, cookie login/origin/rotation, logout and password change`; `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (server hashes and looks up tokens in the identity store; invalid/expired tokens are 401). |
| 7.2.2 Dynamically generated session tokens, not static API secrets | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (two authentications produce distinct tokens; no static token exists). |
| 7.2.3 Reference tokens unique, CSPRNG-generated, at least 128 bits entropy | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (32 random bytes = 256 bits, base64url 43 chars, unique; `Session.create` uses `crypto.getRandomValues`). |
| 7.2.4 New session token generated on authentication, including reauthentication, and current token terminated | 1 | met | `apps/server/test/asvs-auth.test.ts` › `session fixation: login rotates a pre-set cookie session and returns no token in the body` (pre-set and previous cookie sessions are deleted and replaced); `apps/server/test/auth.test.ts` › `auth: public health, protected routes, token, cookie login/origin/rotation, logout and password change`. Token issuance creates fresh independent bearer sessions; clients discard their previous token. |

### V7.3 Session timeout

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.3.1 Inactivity timeout enforcing reauthentication | 2 | open | OPEN-8: sessions have only the fixed seven-day absolute expiry in `apps/server/src/auth/session.ts`; no idle/inactivity timeout exists. |
| 7.3.2 Absolute maximum session lifetime enforcing reauthentication | 2 | met | `apps/server/test/auth.test.ts` › `expired sessions are rejected and removed` (expired session is 401 and deleted); `apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime` (expiry exactly 7 days; cookie `Max-Age=604800` verified in `apps/server/test/auth.test.ts` › `auth: public health, protected routes, token, cookie login/origin/rotation, logout and password change`). |

### V7.4 Session termination

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.4.1 Logout or expiration immediately disallows further session use | 1 | met | `apps/server/test/auth.test.ts` › `auth: public health, protected routes, token, cookie login/origin/rotation, logout and password change` and `expired sessions are rejected and removed`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session`. |
| 7.4.2 All active sessions terminated when account is disabled or deleted | 1 | met | `apps/server/test/auth.test.ts` › `disabling a user or resetting a password revokes sessions; sign-in is throttled`; `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (bearer and cookie sessions both become 401 after disable). No account-deletion route exists; disabling covers the available lifecycle action. |
| 7.4.3 Option to terminate all other active sessions after password/factor change | 2 | met | `apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session` (password change and admin reset revoke every session, including the current one, which is stronger than an option to terminate others). MFA settings updates do not exist (OPEN-5). |
| 7.4.4 Every authenticated page has easy, visible logout access | 2 | open | OPEN-9: Studio has a tested account-menu logout (`apps/studio/app/(workspace)/_components/shell.test.tsx` › `shows account details, settings and logout in the account popover`), but Chat's authenticated UI has no logout control or `auth.logout` call (only the proxy allowlist in `apps/chat/lib/api-access.ts`). |
| 7.4.5 Administrators can terminate active sessions for an individual or all users | 2 | open | OPEN-10: no admin session list/revocation route or UI exists. Admins can only indirectly revoke a user's sessions by disabling the account or resetting its password. |

### V7.5 Defenses against session abuse

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.5.1 Full reauthentication before modifying authentication-sensitive account attributes | 2 | not applicable | No user-facing endpoint changes email, phone, MFA or account-recovery attributes. Admin-only `PATCH /api/users/:userID` changes name/role/disabled, and password change requires the current password (`apps/server/test/asvs-auth.test.ts` › `logout revokes only the current session; password change, reset and disable revoke every session`; 6.2.3). |
| 7.5.2 Users can view and, after reauthentication, terminate any/all active sessions | 2 | open | OPEN-11: there is no authenticated session-list or other-session revocation API/UI; only the current session can be logged out. |
| 7.5.3 Further authentication before highly sensitive transactions | 3 | not applicable | Level 3 requirement, outside this L2 mapping. |

### V7.6 Federated reauthentication

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 7.6.1 RP/IdP session lifetime and termination behave as documented with reauthentication | 2 | not applicable | No federated Relying Party or Identity Provider integration exists. |
| 7.6.2 Session creation requires user consent or an explicit action | 2 | met | `apps/server/test/asvs-auth.test.ts` › `both session-creating paths share sign-in controls and no request without credentials creates a session` (only explicit credential POSTs to login/token create sessions; anonymous/failed/empty requests set no cookie or token); `apps/server/test/asvs-auth.test.ts` › `session fixation: login rotates a pre-set cookie session and returns no token in the body`. |

## V9 Self-contained Tokens

The application does not issue or accept self-contained tokens (no JWT, JWS, SAML or similar tokens). Session and
bearer credentials are opaque 256-bit reference tokens whose SHA-256 digest is looked up on the server (see V7.2-V7.3).
OAuth/OIDC is not implemented (see V10). Therefore every V9 L1/L2 requirement is not applicable.

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 9.1.1 Self-contained tokens validated via digital signature or MAC before use | 1 | not applicable | No self-contained tokens are used; opaque session tokens are verified by server-side hash lookup (`apps/server/test/asvs-auth.test.ts` › `session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime`). |
| 9.1.2 Only allowlisted algorithms (never `none`) create/verify self-contained tokens | 1 | not applicable | No JWT/JWS/SAML algorithms are used. |
| 9.1.3 Validation key material from trusted pre-configured sources (jku/x5u/jwk allowlist) | 1 | not applicable | No self-contained token headers or remote key sources are processed. |
| 9.2.1 Token validity time span (`nbf`/`exp`) enforced | 1 | not applicable | No self-contained token claims are used; opaque session expiry is enforced separately (`apps/server/test/auth.test.ts` › `expired sessions are rejected and removed`). |
| 9.2.2 Token type/purpose validated before accepting contents | 2 | not applicable | No token types (access/ID tokens) exist; opaque tokens are session reference tokens only. |
| 9.2.3 Token audience validated against a service allowlist | 2 | not applicable | No self-contained tokens or `aud` claims are used. |
| 9.2.4 Shared signing key issuers use unique audience restrictions | 2 | not applicable | No self-contained token issuer or signing keys exist. |

## V10 OAuth and OIDC

The application is not an OAuth client, OAuth resource server, OAuth authorization server, OIDC relying party or
OpenID Provider. It has no authorization/token endpoints, redirect URIs, grants, refresh tokens, consent screens, client
registration, federation metadata or ID tokens. Every V10 L1/L2 requirement is therefore not applicable.
`apps/server/test/asvs-auth.test.ts` › `no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts`
also verifies that common OAuth/OIDC callback routes are absent and cannot create or link accounts.

### V10.1 Generic OAuth and OIDC security

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.1.1 Tokens sent only to components that strictly need them | 2 | not applicable | No OAuth/OIDC tokens are issued or handled. |
| 10.1.2 Authorization response values bound to the initiating user-agent session/transaction (state/nonce/PKCE) | 2 | not applicable | No OAuth/OIDC authorization flow exists. |

### V10.2 OAuth client

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.2.1 Code flow CSRF protection via PKCE or `state` | 2 | not applicable | No OAuth client or code flow exists. |
| 10.2.2 Multi-authorization-server mix-up defense (`iss` validation) | 2 | not applicable | No OAuth client or authorization servers exist. |

### V10.3 OAuth resource server

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.3.1 Resource server accepts only access tokens intended for its audience | 2 | not applicable | No OAuth resource-server access tokens exist; API authentication uses local opaque session tokens. |
| 10.3.2 Authorization decisions use delegated-authorization claims (`sub`, `scope`, `authorization_details`) | 2 | not applicable | No OAuth access-token claims are used; local role/ownership checks apply. |
| 10.3.3 Unique user identified from non-reassignable claims (`iss` + `sub`) | 2 | not applicable | No OAuth token claims are used; local account IDs identify users. |
| 10.3.4 Resource server checks authentication strength/method/recency claims (`acr`, `amr`, `auth_time`) | 2 | not applicable | No OAuth/OIDC access tokens are accepted. |

### V10.4 OAuth authorization server

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.4.1 Redirect URIs validated against pre-registered exact allowlist | 1 | not applicable | No OAuth authorization server or client registration exists. |
| 10.4.2 Authorization codes single-use with revocation on replay | 1 | not applicable | No authorization codes are issued. |
| 10.4.3 Authorization codes short-lived (<=10 min for L1/L2) | 1 | not applicable | No authorization codes are issued. |
| 10.4.4 Only required grants allowed; implicit and password grants not used | 1 | not applicable | No OAuth authorization server grants exist. |
| 10.4.5 Refresh token replay mitigated (sender-constrained or rotation) | 1 | not applicable | No OAuth refresh tokens are issued. |
| 10.4.6 Code grant requires PKCE with S256 (not `plain`) | 2 | not applicable | No OAuth code grant exists. |
| 10.4.7 Unauthenticated dynamic client registration mitigations | 2 | not applicable | No dynamic client registration exists. |
| 10.4.8 Refresh tokens have an absolute expiration | 2 | not applicable | No OAuth refresh tokens are issued. |
| 10.4.9 Refresh/reference access tokens revocable by the user via AS UI | 2 | not applicable | No OAuth authorization server tokens exist. |
| 10.4.10 Confidential client authentication on backchannel requests | 2 | not applicable | No OAuth client backchannel requests exist. |
| 10.4.11 AS assigns only required scopes to the OAuth client | 2 | not applicable | No OAuth clients or scopes exist. |

### V10.5 OIDC client

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.5.1 ID Token replay mitigated via `nonce` matching | 2 | not applicable | No OIDC relying party or ID Tokens exist. |
| 10.5.2 User uniquely identified from non-reassignable ID Token `sub` | 2 | not applicable | No OIDC relying party or ID Tokens exist. |
| 10.5.3 AS metadata issuer URL exactly matches pre-configured issuer | 2 | not applicable | No OIDC discovery/metadata is consumed. |
| 10.5.4 ID Token audience (`aud`) equals client_id | 2 | not applicable | No OIDC relying party or ID Tokens exist. |
| 10.5.5 OIDC back-channel logout token verified (`logout+jwt`, `event`, no `nonce`, short expiry) | 2 | not applicable | No OIDC back-channel logout exists. |

### V10.6 OpenID Provider

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.6.1 OP allows only `code`, `ciba`, `id_token` or `id_token code` response modes | 2 | not applicable | The application is not an OpenID Provider. |
| 10.6.2 OP mitigates forced-logout DoS with user confirmation or logout parameters | 2 | not applicable | No OpenID Provider logout endpoint exists. |

### V10.7 Consent management

| Requirement | Level | Status | Evidence / reason |
| --- | :---: | --- | --- |
| 10.7.1 Authorization server ensures user consent for each authorization request | 2 | not applicable | No OAuth authorization server or consent flow exists. |
| 10.7.2 Consent prompt presents sufficient and clear authorization information | 2 | not applicable | No OAuth consent UI exists. |
| 10.7.3 User can review, modify and revoke granted consents | 2 | not applicable | No OAuth consent management exists. |

## Open findings

Each finding below is a proposed follow-up issue to be created with `discovered-from: agent_playground-lv6.2`. The
Factory building phase for this issue does not permit invoking `bd`, so they are not filed in this phase.

- **OPEN-1 — Authentication threat controls and anti-lockout documentation (6.1.1).** Document rate limiting,
  anti-automation and adaptive response for `POST /api/auth/login` and `POST /api/auth/token`, and prevent targeted
  account lockout caused by the per-email in-memory throttle (`apps/server/src/auth/throttle.ts` blocks any email after
  5 failures for 10 minutes). Add tests for rate-limit configuration, recovery and resistance to malicious lockout.
- **OPEN-2 — Context-specific password denylist (6.1.2, 6.2.11).** Document a context-specific word list (organization,
  product, role, project names) and reject matching passwords on create/change/reset with tests.
- **OPEN-3 — Common and breached password checks (6.2.4, 6.2.12).** Check passwords on registration/admin create,
  password change and admin reset against at least the top-3000 common passwords matching the policy and a breached
  password corpus, with tests.
- **OPEN-4 — UI password-field regression tests (6.2.6, 6.2.7).** Add UI tests asserting login and user-management
  password inputs render masked (`type=password`), autocomplete hints are present, and paste/password-manager input is
  not blocked. Implementation already uses Mantine `PasswordInput` in Studio and Chat; the claimed server-test paths
  cannot assert DOM behavior.
- **OPEN-5 — MFA enforced on every session-creating path (6.3.3).** Add a second factor (or documented combination of
  single-factor mechanisms) to the shared sign-in flow and require it on both `POST /api/auth/login` and
  `POST /api/auth/token`, with per-path bypass regression tests. Once MFA exists, factors' lifecycle/recovery
  requirements (6.4.4, 6.5.1-6.5.5, 6.6.1-6.6.3) become applicable and need their own tests.
- **OPEN-6 — Document inactivity timeout and NIST deviation rationale (7.1.1).** Define the session inactivity
  timeout and absolute maximum lifetime in security documentation, including justification for any deviation from NIST
  SP 800-63B reauthentication guidance.
- **OPEN-7 — Define concurrent session limit and behavior at the maximum (7.1.2).** Document how many parallel
  sessions one account may have and what happens at the limit, or enforce a limit, with tests.
- **OPEN-8 — Enforce an inactivity timeout (7.3.1).** Add idle expiry (for example per-session last-activity tracking)
  so reauthentication is required after inactivity; currently only the seven-day absolute expiry exists.
- **OPEN-9 — Add visible logout to every authenticated Chat page (7.4.4).** Chat's authenticated UI has no logout
  control; add one that calls `auth.logout` and clears client state, with a UI test. Studio already has a tested logout
  control in the account popover.
- **OPEN-10 — Admin active-session management (7.4.5).** Add admin APIs/UI to list and terminate active sessions for
  an individual user or all users, with authorization and revocation tests.
- **OPEN-11 — User-visible session list and termination after reauthentication (7.5.2).** Add an authenticated way to
  view active sessions and terminate one or all after reauthentication, with takeover/revocation tests.
