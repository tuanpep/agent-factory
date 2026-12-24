# Sign in with Google and GitHub

Status: built in four phases; testing against real Google and GitHub applications is still pending. Written 2026-12-24
against `dev` at `02497c9` by reading source and provider documentation. "What exists" and "Gaps" describe that
revision. To set it up, see the [operator guide](../security/social-login-setup.md).

## Summary

- **Google already works on paper.** It is a standard OIDC provider and the shipped SSO flow supports it with
  configuration only. It lacks one safety rule (who may claim an email), clear errors and a branded button.
- **GitHub needs code.** Its documented login flow is OAuth 2.0 plus REST calls, with no ID token carrying an email.
- **Both reuse what exists:** the start/callback routes, single-use state, correlation cookie, `auth_identity` table,
  MFA gate and session creation. No new dependency and no database migration.
- **The main risk is account takeover through email linking**, not the OAuth exchange. A GitHub login must never attach
  itself to an existing account because the emails match. The owner connects it from settings while signed in.

## What exists

| Piece | Where | State |
| --- | --- | --- |
| Code flow, PKCE S256, state, nonce | `apps/server/src/auth/oidc.ts` | Done, OIDC only |
| Start, callback, linking | `apps/server/src/handlers/auth.ts` (`finishSso`, `linkAccount`) | Done |
| Provider settings | `Settings.SsoProvider` in `packages/contracts/src/settings.ts` | Done, no provider type |
| Identities, unique on provider + subject | `packages/builder/src/identity-store.ts` | Done |
| Login buttons | `sso-providers.tsx` in both apps | Text only |
| Admin settings form | Studio `settings-page.tsx`, `_lib/sso-settings.ts` | Generic OIDC fields |
| List and unlink identities | `packages/ui/src/components/settings-panel.tsx` | No way to connect one |

## Gaps

| # | Gap | Why it matters |
| --- | --- | --- |
| 1 | No GitHub adapter | GitHub sign-in is impossible |
| 2 | `email_verified` alone allows linking by email | Google says it is not authoritative for an address that is neither `@gmail.com` nor on a Workspace account (`hd` present). A personal Google account made with a work address can outlive the job |
| 3 | No signed-in "connect" flow | Without it, GitHub cannot be added safely to an existing account |
| 4 | Callback failures return raw JSON | The callback is a page navigation, so a user who clicks Cancel sees a JSON error |
| 5 | SSO success and refusal are not written to the auth audit | Only the password path appends `auth.signed_in`; admins cannot see SSO logins |
| 6 | `next` is dropped | Users always land on `/` after SSO |
| 7 | Account and identity are created in two writes | A failure between them leaves an account with no sign-in method |

## Provider facts that shape the design

**Google**

- Issuer `https://accounts.google.com`; live discovery lists `client_secret_basic` and S256, which the adapter uses.
- `sub` is the stable key. Email can change. The `hd` *request parameter* is only a hint; the `hd` *claim* must be
  checked.
- Redirect URIs match exactly, need HTTPS and cannot be raw IPs. Localhost is exempt.
- An app in Testing is limited to 100 test users, but Google exempts apps that request only name, email and profile.
  Publish it to production anyway. Choose Internal if every user is in one Workspace.
- A custom button must use the standard color "G" on white with text such as "Sign in with Google", and be at least as
  prominent as other third-party options. The buttons use the four-color G that Google's sign-in script ships; the
  branding page now shows a gradient G, so settle that before release.

**GitHub**

- Authorize at `https://github.com/login/oauth/authorize`, exchange at `/login/oauth/access_token`. PKCE is supported
  on github.com with S256 only.
- The stable key is the numeric `id` from `GET /user`. The `login` name can be renamed, so never key on it.
- `GET /user/emails` returns each address with `primary` and `verified`. It needs the `user:email` scope on an OAuth
  app, or read access to the "Email addresses" permission on a GitHub App. The `email` on `/user` may be null.
- GitHub publishes OIDC metadata at `https://github.com/login/oauth`, but its claims include neither email nor nonce,
  and the OAuth docs reviewed do not describe it as a login method. Do not build on it.
- Newly registered apps issue only expiring tokens from 2027-01-05. This has no effect here because the token is
  used during the callback and discarded.
- Wildcard callback matching can be switched off per callback URL. Switch it off.

## Decisions

1. **Extend the SSO flow.** No auth library, no second set of routes.
2. **Provider `type`: `oidc`, `google` or `github`**, default `oidc`, so stored settings stay valid. `issuer` stays in
   the stored record and is fixed by type for Google and GitHub. That also lets the previous server version still parse
   settings after a rollback. Treat a stored `oidc` provider with
   Google's issuer as `google`, so the stricter linking rule covers it too.
3. **`github.ts` is the GitHub adapter.** It reuses `oauth4webapi` for PKCE, state and the exchange. AGENTS.md
   currently names `oidc.ts` as that SDK's only importer, so export the needed functions from there and import them.
4. **Adapters return one shape:** `{ subject, name, emails: [{ address, verified, authoritative, primary }] }`.
   Linking rules live in one place and do not know provider details.
5. **Linking depends on whether the provider is authoritative for the address:**

   | Situation | Google | GitHub | Generic OIDC |
   | --- | --- | --- | --- |
   | Provider + subject already linked | Sign in | Sign in | Sign in |
   | Verified, allowed email matches an account | Link only if `@gmail.com` or `hd` present | Refuse; ask to connect from settings | Link (unchanged) |
   | No account, `autoProvision` on, allowed domain | Create only if authoritative | Create from a verified email | Create (unchanged) |
   | Anything else | Refuse | Refuse | Refuse |

6. **`autoProvision` stays off by default.** Turning it on with `gmail.com` allowed is open registration, and on GitHub
   a former employee may still hold a verified work address. Studio must warn in both cases.
7. **Social accounts are never created as admin.** Reject `defaultRole: "admin"` for `google` and `github`.
8. **Request the minimum and keep nothing.** Google: `openid email profile`. GitHub: `user:email`. Provider tokens are
   never stored or logged.
9. **The local MFA gate still applies** after a social sign-in.
10. **Use a GitHub OAuth app** dedicated to login. It is simpler to set up than a GitHub App, and dedication matters
    because GitHub adds any scopes the user granted that app earlier. The adapter should also work with a GitHub App.

## Work, in order

Each phase is one pull request that can ship alone.

### Phase 1: make the current flow safe and usable

Covers gaps 2 and 4 to 7. Google is usable at the end of it.

- `packages/contracts`: add `type` to `Settings.SsoProvider` and `Auth.SsoProvider`; fix the issuer for known types;
  add optional `next` to `SsoStartInput`; add an `SsoError` enum: `cancelled`, `expired`, `refused`, `link_required`,
  `unavailable`, `failed`.
- `oidc.ts`: return the new shape, including authority computed from `hd` and `@gmail.com`; send
  `prompt=select_account` for Google.
- `handlers/auth.ts`: apply the linking table; redirect failures to `/login?ssoError=<code>` instead of JSON. Use a
  relative URL when the transaction is unknown, since its origin is then unknown too.
- Validate `next` on the server as a same-site path before storing it in the transaction. Carry it through the MFA step.
- Append `auth.signed_in` with reason `sso:<provider id>` and `auth.sign_in_failed` with the error code. For accounts
  with MFA, record success only after the second factor. Never record the email, code or token.
- `identity-store`: add `createUserWithIdentity`, atomic in memory and PostgreSQL, with contract tests for both.
- Both login pages: show a translated message for each code (en and vi).

**Done when** Google sign-in works end to end with a real test client, an unlinked non-authoritative address is
refused, and cancelling returns to a readable login page.

### Phase 2: connect an account from settings

Covers gap 3. It must ship before GitHub.

- New route `POST /api/auth/identities/start`, policy `recent`, with an allowed `Origin`. Add it to `Api.routes`,
  `policy.ts`, the client and `apps/chat/lib/api-access.ts`.
- The stored transaction gains `intent: "signin" | "link"` and, for links, the user ID. The callback requires a live
  session for that same user, then adds the identity. It does not create a session or an account.
- An identity that belongs to someone else is refused, never moved. Email match and domain are not required here,
  because the user has proved control of both accounts.
- `settings-panel.tsx`: list unconnected providers with a Connect button; handle the re-authentication prompt.
- Add `auth.identity_linked` and `auth.identity_unlinked` audit types.

**Done when** a user can connect and disconnect Google in both apps, and a link started by one user cannot finish in
another user's session.

### Phase 3: GitHub

- `apps/server/src/auth/github.ts`: build the authorize URL (`user:email`, state, PKCE, `prompt=select_account`),
  exchange the code with the secret in the form body, then call `/user` and `/user/emails` with a version header, a
  generic `User-Agent` and a timeout.
- Treat an error body on an HTTP 200 token response as a failure. Refuse if the emails call fails.
- Choose the email for a new account: the verified primary if its domain is allowed, otherwise the first verified
  allowed address in alphabetical order.
- Mark every GitHub address non-authoritative.
- Handler: select the adapter by `type`; the rest of the flow is shared.

**Done when** a new user can sign in where provisioning allows it, an existing user can connect GitHub and then sign in
with it, and a matching email alone returns `link_required`.

### Phase 4: buttons, admin form and documentation

- Move the two copies of `sso-providers.tsx` into one component in `@xone/ui`, with each site's calls passed in.
- Google and GitHub icons as inline SVG, which the current CSP allows. Follow the Google button rules above.
- Studio form: choose Google, GitHub or custom OIDC. Known types hide the issuer, show Studio's callback URL to copy
  (Chat's address is not known to Studio) and warn about open registration.
- Log one line per provider failure: provider ID, stage and a safe reason. Give OpenID Connect calls a timeout.
- Update README, `AGENTS.md`, `apps/server/AGENTS.md`, `docs/security/asvs-auth.md` and add a setup guide.

## Tests

Use real local servers, no mocks. Extend `test/lib/oidc-idp.ts` with `hd` and add a small local GitHub server.
Endpoints are injected through handler options in tests only, never through settings.

| Area | Cases |
| --- | --- |
| Google | Gmail; Workspace with `hd`; work address without `hd` refused; changed email with the same `sub` still signs in |
| GitHub | Private email; unverified primary; no verified email; renamed login; denied consent; 200 with error body; emails call returning 403 or timing out; wrong PKCE verifier |
| Linking | Existing email gives `link_required`; other user's session; signed out mid-flow; identity already owned; disabled and service accounts |
| Redirects | `next` as `//host`, `/\host`, absolute URL and control characters; unknown state; replayed state |
| Compatibility | Stored provider with no `type`; new settings parsed by the old schema |
| Audit | Success, refusal and MFA order; no email or token in any record |

Before release, sign in by hand with real Google and GitHub test apps from Chat and Studio.

## Setup for operators

The callback is `<site origin>/api/auth/sso/callback`. Register one per site, because Chat and Studio have different
origins:

```text
https://<chat-host>/api/auth/sso/callback
https://<studio-host>/api/auth/sso/callback
http://localhost:3000/api/auth/sso/callback   (development client only)
http://localhost:3002/api/auth/sso/callback   (development client only)
```

1. **Google:** in Google Cloud, configure the consent screen (Internal, or External and published), then create a "Web
   application" OAuth client with the callbacks above.
2. **GitHub:** register an OAuth app, add the callbacks, turn wildcard matching off and generate a client secret. If
   the form will not take both callbacks, use a GitHub App, which accepts up to 10. One app per site does not work: both
   sites read the same provider list.
3. **Server:** set `XONE_SECRET_KEYS`, `XONE_SECRET_KEY_ACTIVE`, `XONE_COOKIE_SECURE=1` and both hosts in
   `XONE_ALLOWED_HOSTS`. Allow outbound HTTPS to `accounts.google.com`, `oauth2.googleapis.com`, `github.com` and
   `api.github.com`.
4. **Studio:** add the provider under Settings with its client ID, secret and allowed email domains. An empty domain
   list lets nobody link by email or register.

Use separate development and production clients.

## Rollout

1. Ship phase 1, then enable Google with `autoProvision` off and check the audit entries.
2. Ship phase 2, then phase 3, and enable GitHub with `autoProvision` off.
3. To disable a provider, remove it from settings. Linked identities stay and work again if it returns with the same ID.
   Accounts without a password cannot sign in meanwhile, so send them a reset link.

Never reuse a provider ID for a different issuer: identities are keyed on that ID. Studio should lock the ID and type
after the first save.

## Limits and what is left out

- Pending sign-ins are held in server memory. A restart fails sign-ins in progress, and more than one server instance
  would need a shared store.
- Removing someone at Google or GitHub does not end their Xone session. Disable the account in Xone.
- Accounts with no password confirm sensitive actions by signing in again; there is no in-place SSO confirmation.
- Not included: GitHub organization or team restrictions, GitHub Enterprise Server, avatars, Google One Tap, and any
  use of provider tokens for repositories or Drive.

## Questions to settle

| Question | Recommendation |
| --- | --- |
| Who may register? | Invited users only. Consider auto-provisioning for a Google Workspace domain later |
| Is GitHub restricted to one organization? | Not in this version; it needs the broader `read:org` scope |
| May an invited user accept by social login? | Not yet: accept with a password, then connect. Add it if this proves annoying |

## Sources

- Google: [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect),
  [claims reference](https://developers.google.com/identity/openid-connect/reference),
  [verifying ID tokens and email authority](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token),
  [redirect URI rules](https://developers.google.com/identity/protocols/oauth2/web-server),
  [app audience](https://support.google.com/cloud/answer/15549945),
  [button branding](https://developers.google.com/identity/branding-guidelines)
- GitHub: [authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps),
  [user emails API](https://docs.github.com/en/rest/users/emails),
  [GitHub App callback URLs](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url),
  [PKCE support](https://github.blog/changelog/2025-07-14-pkce-support-for-oauth-and-github-app-authentication/)
