# @xone/studio

Xone Studio: the site where people build agents. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`.

`bun run dev` from the repo root starts it on http://127.0.0.1:3002 together with Chat and the agent server.

| Path     | What it is                                                                |
| -------- | ------------------------------------------------------------------------- |
| `/login` | Email/password sign-in; sets the HttpOnly session cookie used by `/api/*` |
| `/`      | Signed-in home (foundation shell only; feature screens not present yet)   |

The server requires a signed-in session; the first admin is created at startup from `XONE_BOOTSTRAP_ADMIN_EMAIL` and
`XONE_BOOTSTRAP_ADMIN_PASSWORD` when no accounts exist. The site still binds to localhost by default. `/api/*` is
forwarded to `XONE_SERVER_URL`, else `http://localhost:${XONE_PORT}`, and the server enforces route policy, ownership,
cookie Origin checks and the `Host` allowlist.
