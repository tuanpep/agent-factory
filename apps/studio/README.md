# @xone/studio

Xone Studio: the site where people build agents. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`.

`bun run dev` from the repo root starts it on http://127.0.0.1:3002 together with Chat and the agent server.

| Path        | What it is                                                   |
| ----------- | ------------------------------------------------------------ |
| `/agents`   | Agents, broken ones included; create, change and delete      |
| `/registry` | Policies, skills and their files, MCP servers, prompt blocks |
| `/ceiling`  | The policy that caps every agent                             |

The server has no authentication yet, so this site binds to localhost and must not be exposed.
`/api/*` is forwarded to `XONE_SERVER_URL`, else `http://localhost:${XONE_PORT}`.
