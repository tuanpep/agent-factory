# Secrets: how they are kept, rotated and recovered

## What is kept and where

| Secret                                                                    | Kept as                          | Read by                                                                                                                  |
| ------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Per-user secrets                                                          | sealed, `user_secret`            | the owner's toolboxes and connections; an admin's also by sign-in providers, webhooks and HTTP guardrails that name them |
| Model provider keys                                                       | sealed, `model_provider`         | model and embedding calls                                                                                                |
| OAuth client secrets, access and refresh tokens                           | sealed, in the connection record | the connection's toolbox                                                                                                 |
| TOTP seeds                                                                | sealed, `account`                | sign-in                                                                                                                  |
| Channel inbound and outbound secrets                                      | sealed, `channel_binding`        | the channel                                                                                                              |
| A2A notification tokens and credentials                                   | sealed, `push_config`            | the notification address its caller gave                                                                                 |
| Passwords                                                                 | Argon2id                         | sign-in                                                                                                                  |
| Sessions, personal access tokens, agent keys, recovery codes, link tokens | SHA-256 of a random value        | sign-in and API calls                                                                                                    |
| Database, storage and mail credentials, the keyring                       | environment (`XONE_*`)           | the server only; toolboxes and MCP servers can never use a `XONE_*` name                                                 |

No route returns a sealed value, not even to an admin.

## Encryption

Values are sealed with AES-256-GCM (WebCrypto) under the active key, with a fresh random 96-bit nonce and a 128-bit tag.
What the value is for, its owner and its name are bound as authenticated data, so ciphertext moved to another row, field or
kind does not open. A value that does not open is an error, never a fallback to another secret.

Values from before this binding covered the kind (format 1) still open. New writes use format 2, and re-wrapping converts
the rest. **An older release cannot read format 2**: upgrade every server before relying on the new one, and do not roll
back after it has written secrets. When `GET /api/keyring` shows no format 1 values, set `XONE_SECRET_ACCEPT_V1=false` so
they are refused from then on.

With random nonces one key must not seal more than 2^32 values (NIST SP 800-38D). Rotate at least every two years, and
at once after a suspected leak.

## Rotate the encryption key

1. Generate a key:

   ```bash
   openssl rand -base64 32
   ```

2. Add it to `XONE_SECRET_KEYS` on **every** server, keep `XONE_SECRET_KEY_ACTIVE` as it is, and restart them. Each
   server must be able to read the new key before any server writes with it.
3. Set `XONE_SECRET_KEY_ACTIVE` to the new key on every server and restart.
4. As an admin who signed in within the last 10 minutes, call `POST /api/keyring/rewrap` with `{}` until `remaining` is 0.
   A call changes at most `limit` records (500 unless given) and may be interrupted or repeated. Records that another
   request changed meanwhile count as `skipped`, and the next call takes them.
5. If `failed` is not 0, `GET /api/keyring` shows the kind and key ID. `available: false` means that key is not in
   `XONE_SECRET_KEYS`: add it again. Otherwise the stored value is damaged and must be entered again.
6. Wait a few minutes, call `GET /api/keyring` again, and remove the old key only while `remaining` is 0.
7. Keep the old key offline for as long as you keep database backups made with it.

`config.keyring.rewrapped` in the configuration audit records who did it and how many records changed.

## When a key or a secret leaks

**An encryption key leaked.** Whoever has it and a copy of the database or a backup can read every secret in it.
Re-wrapping protects new copies only; it does not take back what was readable.

1. Rotate the key as above, starting now.
2. Replace the secrets themselves at the service that issued them, then in Studio: provider keys, per-user secrets, OAuth
   client secrets and the sign-in client secret.
3. Revoke OAuth grants at the provider, then authorize the connections again.
4. Disable each channel binding and make a new one, since its secrets cannot be changed.
5. Have everyone with TOTP disable it and enroll again.
6. Destroy or restrict old backups, and read the audit log for the exposed period.

**One secret leaked.** Replace it at its service first, then store the new value. The new value is used from the next call
on, by every server. A call already under way may finish with the old one.

**An account was taken over.** Disable it, which ends its sessions and access tokens. Replace the secrets that its
toolboxes use. Deleting the account also deletes its stored secrets and personal connections.

**The environment leaked.** Replace the database, storage and mail credentials as well as the keyring.

## Who may use which secret

- A toolbox credential reads its owner's secret. Only the owner or an admin may add or change one, and other maintainers
  can test only the credentials of the published version.
- Environment names work only for toolboxes of a current admin and for older toolboxes with no owner. An MCP header also
  needs the name in the `registry.allowEnv` setting. When the owner stops being an admin, open MCP connections that use
  one refuse further calls.
- A sign-in provider is pinned to the admin whose secret it uses. That admin cannot be disabled, demoted or deleted, nor
  the secret deleted, until the provider uses another admin's secret. The same protects webhooks and HTTP guardrails when
  no other admin has a secret of that name.
- A provider key belongs to its base URL and kind, and an OAuth client secret to its client ID. Changing those needs the
  secret again.

## Known limits

- An OAuth sign-in that has started but not finished lives in the memory of the server that started it. After a restart,
  or when another server gets the callback, the user has to start again.
- Encryption protects the database and its backups, not a server that has been taken over: it holds the keys.
- An admin can make a toolbox send a secret or a non-`XONE_*` environment value to a host of their choice.
- Known values are masked as they are and in URL, JSON, hex and base64 form. A service that changes a secret in another
  way before returning it can get it past the mask.
- Someone who can write to the database can point a provider at another address.
