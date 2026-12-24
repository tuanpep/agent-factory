# Set up sign-in with Google and GitHub

For operators. How the flow works and which account it signs in to is in the README,
[Single sign-on](../../README.md#single-sign-on); the reasoning is in the
[proposal](../proposals/social-login.md).

Nothing here has been run against a real Google or GitHub application yet. Use the [checklist](#test-by-hand) before
relying on it.

## Callback URLs

The callback is `<site origin>/api/auth/sso/callback`. Chat and Studio are separate origins, so register both:

```text
https://<chat-host>/api/auth/sso/callback
https://<studio-host>/api/auth/sso/callback
http://localhost:3000/api/auth/sso/callback   (development client only)
http://localhost:3002/api/auth/sso/callback   (development client only)
```

Studio shows its own callback URL under Settings. It does not know Chat's address.

Use separate clients for development and production.

## Register with Google

1. In Google Cloud, configure the consent screen: **Internal** when every user is in one Workspace, otherwise
   **External**, and publish it to production.
2. Create an OAuth client of type **Web application**.
3. Add the callback URLs as authorized redirect URIs. They must match exactly, use HTTPS and cannot be IP addresses.
   `localhost` is exempt.
4. Keep the client ID and client secret for Studio.

Only `openid email profile` is requested.

## Register with GitHub

1. Register an **OAuth app** used for nothing but this sign-in: GitHub adds any scope a user granted the app before.
2. Add both callback URLs and switch wildcard matching off for each.
3. Generate a client secret.

If the form takes only one callback URL, register a **GitHub App** instead, which accepts up to ten, and give it the
"Email addresses" account permission. Do not register one app per site: both sites read the same provider list, so each
would offer the other's app and fail on its callback URL.

Only `user:email` is requested, and the access token is discarded after sign-in.

## Configure the server

| Setting | Value |
| --- | --- |
| `XONE_SECRET_KEYS`, `XONE_SECRET_KEY_ACTIVE` | The keyring that encrypts client secrets |
| `XONE_ALLOWED_HOSTS` | Both sites' host names, and the name the sites use to reach the server |
| `XONE_COOKIE_SECURE` | `1` behind HTTPS |

Set `XONE_ALLOWED_HOSTS` for the server and for both sites. Both sites must send their `/api` calls to the same server.

The server, not the browser, calls these hosts over HTTPS. Allow them outbound:

| Provider | Hosts |
| --- | --- |
| Google | `accounts.google.com`, `oauth2.googleapis.com` |
| GitHub | `github.com`, `api.github.com` |

Sign-ins in progress are held in memory: run one server instance.

## Enable a provider

In Studio, open **Settings**, **Single sign-on**, **Add provider**, and choose Google, GitHub or Custom OIDC.

1. Enter the client ID and client secret.
2. List the allowed email domains. With none, nobody can register or link by email.
3. Leave **Create accounts on first sign-in** off.
4. Save. The provider ID and type are fixed from now on: linked sign-ins are keyed on the ID. Never reuse an ID for
   another provider.

With account creation off, invite people as usual; each accepts with a password and then connects the provider under
**Settings** (**Preferences** in Studio), **Account**. A Google address that Google controls (`@gmail.com` or
Workspace) on an allowed domain also links by itself.

Turn account creation on only after the checklist passes, and only for domains you control. With `gmail.com` or another
public mail domain it is open registration. With GitHub, a former colleague may still hold a verified work address.
Accounts created this way are never admins.

## Test by hand

Do each step from Chat and from Studio, with a test account at the provider.

- [ ] The login page shows the button, in light and dark.
- [ ] An invited account connects the provider from settings, signs out and signs in with it.
- [ ] After signing in from a link to an inner page, you land on that page.
- [ ] Cancelling at the provider returns to the login page with a message.
- [ ] A GitHub account whose address already belongs to someone is told to connect from settings.
- [ ] An address outside the allowed domains is refused.
- [ ] A Google account on an address Google does not control, such as a work address without Workspace, is refused.
- [ ] An account with two-step verification is still asked for its code.
- [ ] Studio's Audit page shows the sign-ins, the failures and the connected methods.
- [ ] The server log has no line beginning `SSO` for the successful attempts.

## When sign-in fails

The person returns to the login page, or to settings when connecting, with `ssoError=<code>` in the address.

| Code | Meaning | Where to look |
| --- | --- | --- |
| `cancelled` | They declined at the provider | Nothing to do |
| `expired` | No pending attempt matched: over 10 minutes, the server restarted, a second instance, or a lost cookie | Same host from start to callback; `XONE_COOKIE_SECURE=0` for plain HTTP; one server instance |
| `refused` | The account rules said no | Allowed domains, verified address, disabled account, account creation off, Google address Google does not control |
| `link_required` | The address belongs to an existing account | They sign in another way and connect from settings |
| `already_linked` | That provider account is connected to someone else | The other account unlinks it first |
| `unavailable` | The provider was removed, or its secret cannot be read | Server log; settings; the keyring |
| `failed` | The provider or the protocol failed | Server log |

"Couldn't start single sign-on" on the button means the server could not prepare the redirect; the log says `start`.

Each provider failure writes one line, with no URL, address, code or token:

```text
SSO <start|callback> failed for provider <id>: <reason>
```

| In the reason | Likely cause |
| --- | --- |
| `oauth=invalid_client`, `oauth=incorrect_client_credentials` | Wrong client ID or secret |
| `oauth=redirect_uri_mismatch` | The callback URL is not registered. Google shows its own error page instead |
| `TimeoutError`, `code=ConnectionRefused`, `code=ECONNRESET` | An outbound host is blocked or down |
| `GitHubApiError status=403` | GitHub refused the API call: rate limit, or a GitHub App without the email permission |
| `code=OAUTH_JWT_TIMESTAMP_CHECK_FAILED` | The server clock is wrong |
| `client secret is missing or cannot be decrypted` | The secret name is wrong, or the keyring changed |

Refusals by the account rules are not failures of the provider and write no line; they are in the audit log.

## Disable a provider

Remove it in Studio's settings and save. Linked sign-ins are kept and work again if it returns with the same ID.
Accounts without a password cannot sign in meanwhile: send them a password reset link first. Sessions already open
stay open; disable an account to end them.

## Roll back

1. Remove the GitHub providers, then the Google ones, if the problem is in sign-in itself.
2. Roll the sites and server back one release at a time. An older release reads the newer settings.
3. Once anyone has connected or unlinked a sign-in method, do not go back past the release that introduced provider
   types: an earlier server cannot read the `auth.identity_*` audit entries.
4. Before going back that far for any other reason, remove Google and GitHub providers: an earlier server links any
   verified address and does not know GitHub.
