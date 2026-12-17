# @xone/studio

Xone Studio: the site where people build agents. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`.

`bun run dev` from the repo root starts it on http://127.0.0.1:3002 together with Chat and the agent server.

| Path         | What it is                                                                    |
| ------------ | ----------------------------------------------------------------------------- |
| `/login`     | Email/password sign-in; sets the HttpOnly session cookie used by `/api/*`     |
| `/agents`    | Agents, broken ones included; create, change and delete (admin)              |
| `/toolboxes` | Versioned toolboxes, drafts, tests, review submit and admin approve/reject   |
| `/registry`  | Policies, skills and their files, MCP servers, prompt blocks                  |
| `/ceiling`   | The policy that caps every agent                                              |
| `/catalog`   | Compiled model-facing tool catalog                                            |
| `/secrets`   | Own per-user write-only credentials; metadata only after saving               |
| `/reviews`   | Admin review queue for toolbox contributions                                  |
| `/users`     | Admin user management and password reset                                      |
| `/audit`     | Admin toolbox-call audit export (redacted JSON, version/hash/target/outcome)  |

The server requires a signed-in session; the first admin is created at startup from `XONE_BOOTSTRAP_ADMIN_EMAIL` and
`XONE_BOOTSTRAP_ADMIN_PASSWORD` when no accounts exist. Contributors edit and submit their own toolbox drafts and admins
publish or reject them; per-user secrets are encrypted by the server keyring and never returned. The site still binds to
localhost by default. `/api/*` is forwarded to `XONE_SERVER_URL`, else `http://localhost:${XONE_PORT}`, and the server
enforces route policy, ownership, cookie Origin checks and the `Host` allowlist.
