# MCP sign-in: security review checklist

**Status: not reviewed.** The [design](../proposals/mcp-sign-in.md) requires a security review of the code, by someone
other than its author, before `mcpServer.signIn.enabled` is turned on. This file is the checklist for that review. It
records no result until the [sign-off](#sign-off) is filled in by the reviewer.

The requirement is a process rule. No code checks it: an admin who has just signed in can change the setting. Leave the
setting off until the sign-off is complete. Standards mapping: [ASVS V10.3, V10.4 and V10.7](asvs-auth.md#v10-oauth-and-oidc),
including open findings 11 to 13.

## Files in scope

Server:

- `apps/server/src/auth/`: `oauth.ts`, `oauth-client.ts`, `middleware.ts`, `policy.ts`
- `apps/server/src/handlers/`: `oauth.ts`, `oauth-metadata.ts`, `oauth-client.ts`; the SSO return path and
  re-authentication in `auth.ts`; disabling and deleting accounts in `user.ts`
- `apps/server/src/mcp/server.ts`
- `apps/server/src/server.ts`: composition, stream grant check, expiry sweep, request log

Shared packages:

- `packages/builder/src/identity-store.ts`, `identity-store/postgres.ts` (records, transactions, audit events),
  `audit.ts` (export)
- `packages/contracts/src/`: `oauth-client.ts`, `oauth-sign-in.ts`, `oauth-metadata.ts`, `return-path.ts`,
  `settings.ts`, `api.ts`, `api/identity.ts`
- `packages/tools/src/http-request.ts` (outbound checks used to fetch client documents)

Sites:

- `apps/studio/app/oauth/authorize/`, `apps/studio/app/_components/connected-apps.tsx`
- `apps/studio/proxy.ts`, `apps/studio/next.config.ts`
- `apps/chat/lib/api-access.ts` (must not forward the MCP or sign-in routes)

## Threats and controls

Threats are from the design. Test files are in `apps/server/test/` unless a path is given: `endpoints` is
`oauth-endpoints.test.ts`, `store` is `oauth-store.test.ts`, `client` is `oauth-client.test.ts`, `grant` is
`mcp-grant.test.ts`, `discovery` is `oauth-discovery.test.ts`.

Tick a row only after reading both the code and the test.

| Checked | Threat | Control and code | Test |
| :---: | --- | --- | --- |
| [ ] | Stolen authorization code | `S256` required (`handlers/oauth.ts`); 60 seconds, bound to client, return address and verifier, single use, reuse ends the grant (`auth/oauth.ts` `exchange`, store `exchangeOAuthCode`) | endpoints `a code works once, only for what was approved, and only while it lasts`; store `a second use of a code ends its grant`, `two servers racing on one code: one wins, and the grant ends` |
| [ ] | Open redirect through our address | Client and exact return address confirmed before any redirect (`handlers/oauth.ts` request route; `redirectMatches`); page re-checks the target (`authorize/_lib/return-target.ts`) | endpoints `an unconfirmed client or return address is shown and never gets an address to go to`; client `return addresses are https or this computer, where only the port may differ`; `apps/studio/app/oauth/authorize/_lib/return-target.test.ts` |
| [ ] | App pretending to be a known one | Identity is the document's host; name cleaned and marked unverified; listed hosts by default (`auth/oauth-client.ts`, consent page) | client `sign-in is off by default and then accepts only listed hosts`, `cuts the name and removes characters that could disguise it` |
| [ ] | Local program using a known client's ID | Not fully preventable: loopback warning, consent every time, list of apps | `apps/studio/e2e/consent.spec.ts` `signed in: approving returns a code, and removing the app stops it` |
| [ ] | Consent phishing | Page names app, return host and access; approvals off by default; removal (`consent-page.tsx`, `connected-apps.tsx`) | `apps/studio/app/oauth/authorize/_components/consent-page.test.tsx` `sends the raw query and asks, with approvals off`; e2e as above |
| [ ] | Attacker's approval link opened by a victim | Stored request belongs to one person and session, taken once (`takeOAuthRequest`); client checks `state` and PKCE | endpoints `only the session that made a request can answer it, once` |
| [ ] | Cross-site request approves | Cookie session only, allowed `Origin`, recent sign-in (`handlers/oauth.ts`, `auth/middleware.ts`); page cannot be framed | endpoints `approving needs a browser session, an allowed Origin, a recent sign-in and MFA where required`; e2e (frame headers) |
| [ ] | Mix-up | `iss` on every answer and advertised (`returnTo`, `handlers/oauth-metadata.ts`) | endpoints `a faulty request from a confirmed client is answered with an OAuth error for its return address`, `a denial goes back to the app and is recorded`; discovery `describes the authorization server` |
| [ ] | Server made to fetch internal addresses | Signed-in people only; pinned address checks, `https`, no redirects, no operator-approved internal hosts, size, time and per-person limits (`auth/oauth-client.ts`, `http-request.ts`) | client `never fetches %s, even when the operator approved it for tools`, `connects only to the address it checked when the name changes afterwards`, `refuses a document with %s`, `limits the fetches one person can cause` |
| [ ] | Stolen access token | One hour; three MCP routes; removable; never a recent sign-in (`auth/middleware.ts`) | grant `an app token works on the MCP endpoint and nowhere else`, `an open stream closes soon after the app is removed`; store `a code becomes tokens for the approved grant` |
| [ ] | Stolen refresh token | Rotation; reuse ends the grant; 30 and 90 day limits; digests only | endpoints `a renewal keeps to its grant, and a second use of a refresh token ends it`; store `two servers racing on one refresh token: one wins, and the grant ends`, `a refresh token ends after 30 unused days, and nothing outlives the grant` |
| [ ] | Token for another service or address | `resource` checked and stored; opaque tokens | grant `a token that does not count is refused with a challenge`, `no app token is accepted without a trustworthy public origin` |
| [ ] | Forged `Host` or forwarded headers | All addresses from `XONE_PUBLIC_ORIGIN` | discovery `does not change with a forged Host or forwarded header, and a refused Host gets none`; `apps/studio/proxy.test.ts` `checks the Host of the sign-in metadata like /api` |
| [ ] | Database read by an attacker | SHA-256 digests only; no signing key or client secret | store `no code or token reaches the records` (records only; also read the schema in `identity-store/postgres.ts`) |
| [ ] | Person leaves or loses a role | Account read on every request; grants revoked with sessions in one transaction | store `ending a person's sessions ends their grants and waiting codes`, `a person who is no longer active gets no tokens`; grant `a token that does not count is refused with a challenge` |
| [ ] | Client no longer accepted | Settings and admin record checked at issue, renewal and each call (`accepted`); open streams re-checked (`guarded`) | grant `an access token ends on the next call when %s`, `only listed hosts keep access once the setting is no longer any`, `an access token ends on the next call when its admin-added client is removed`, `an open stream closes soon after the app is no longer accepted`; client `removing a host stops its clients from renewing` |
| [ ] | Flooding the public token routes | Constant-size lookups; `CLIENT_LIMIT` per grant for a real token and per client ID for failing calls; no limit by address. Judge whether the limits are adequate | endpoints `failing calls in one client's name are limited, and do not block the people using it` |
| [ ] | Malicious connected app | Agent permissions apply; without permission it cannot approve, with it only one call at a time; files only from its own runs (`mcp/server.ts`) | grant `an app without permission is not asked and cannot approve`, `an app with permission approves one call, and never always`, `another grant and another person cannot read them` |
| [ ] | Session taken over by another sign-in | MCP sessions and waiting calls belong to the grant | grant `another sign-in of the same person and app cannot use the session`, `the session and a waiting question survive a renewal` |
| [ ] | Secrets in records and logs | No code, token or digest in events or audit; request logs drop queries (`server.ts` `logLine`, `next.config.ts`) | endpoints `the whole code flow, renewal and removal work with oauth4webapi`; `secret-lifecycle.test.ts` `the request log leaves out queries` |
| [ ] | Sign-in loses its way or goes elsewhere | Same-site return path through password, SSO and MFA (`return-path.ts`, `handlers/auth.ts`) | `sso.test.ts` `sso: returns to the path it started from, and nowhere else`; e2e `a password sign-in comes back to the same request`, `single sign-on comes back to the same request`, `a second factor comes back to the same request` |

Accepted risks in the design, for the reviewer to accept or reject:

- [ ] An approved app sees everything the person's agents return to it.
- [ ] A live access token can be used by anyone who holds it, for up to an hour.
- [ ] A compromised server or public origin defeats all of these controls.

## Not tested

No test was found for these. Each needs a manual check, a new test, or a written acceptance.

- [ ] Client metadata documents over real `https`. The document tests send the fetch to a local `http` server, and the
      internal-address tests stop before any connection succeeds. Certificate and server name checks on a pinned
      address are not exercised by the sign-in tests.
- [ ] A whole sign-in with a metadata-document client through the server's routes. The server-level flows use
      admin-added (`ocl_`) clients; document clients are tested at the `OAuthClient` and `OAuth` level.
- [ ] The whole HTTP flow against PostgreSQL, which the design asks for. PostgreSQL is covered at the store level by
      `oauth-store.test.ts` (when `XONE_TEST_DATABASE_URL` is set); the flows with `oauth4webapi` and the MCP client use
      memory stores.
- [ ] Two running servers racing on one code or refresh token. The race tests use two store connections.
- [ ] Third-party MCP clients. On a local throwaway stack (`XONE_PUBLIC_ORIGIN=http://localhost:3002`) MCP Inspector
      CLI 2.21.0 and Claude Code 2.1.358 connected with an admin-added client ID (see `README.md`, MCP sign-in). CIMD,
      dynamic client registration, token refresh and a deployed install remain unproven. The automated tests still use
      the MCP SDK client and `oauth4webapi`. How often a real client loses a renewal answer and must sign in again is
      not measured.
- [ ] Through the HTTP routes with a live access token: password change, password reset, account deletion and demotion.
      The first three are tested at the store level; demotion of an open MCP session is tested with a personal token
      (`mcp.test.ts` `an open session follows its person's current role`).
- [ ] The MFA enrollment gate and the `insufficient_scope` refusal applied to an app access token.
- [ ] An open stream closing after the person is disabled or the grant expires (only removal and client refusal are
      tested).
- [ ] That Studio's request log and any reverse proxy in front of it leave out the query of `/oauth/authorize`.
- [ ] Behavior with several replicas of the per-person fetch limit and the document cache, which are kept in memory.
- [ ] The browser tests (`apps/studio/e2e/consent.spec.ts`) run in CI for pull requests into `main`, not for those into `dev`.
      Run them on the commit under review.

## Sign-off

To be filled in by the reviewer, who must not be the author of the code under review.

| Field | Value |
| --- | --- |
| Reviewer | |
| Date | |
| Commit reviewed | |
| Test results (including PostgreSQL and browser tests) | |
| Findings (link to private reports; no exploit details here) | |
| Accepted risks and untested items | |
| Decision (approve / do not approve turning sign-in on) | |
| Signature | |
