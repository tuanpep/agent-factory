# @xone/chat

Xone Chat: the site where people give agents tasks. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`.

Run `bun install` and `bun run dev` from the repo root: that starts this app on http://localhost:3000 and the agent
server together.

## Pages

| Path | What it is                                                                      |
| ---- | ------------------------------------------------------------------------------- |
| `/`  | Agent console (`modules/agent/`): start runs, follow events, approve tool calls |

Language, color mode, density and motion are set in the settings dialog, opened from the sidebar
(`@xone/ui`).

## Configuration

The app reads the repo root `.env` (the scripts pass `--env-file=../../.env`), the same file as the agent server.
The browser always calls `/api/*`; Next.js forwards the calls in `lib/api-access.ts` to the agent server (`next.config.ts`, `app/env.ts`):

- `XONE_SERVER_URL`, if set, else `http://localhost:${XONE_PORT}` (default port 3001).

No secret reaches the browser.

## Layout

| Path                | Owns                                                             |
| ------------------- | ---------------------------------------------------------------- |
| `app/`              | Thin routes, root layout, error and not-found pages              |
| `modules/agent/`    | Agent console; `lib/run-state.ts` folds server events into views |
| `modules/shell.tsx` | This site's navigation                                           |
| `lib/api-access.ts` | The API calls `proxy.ts` forwards; every other one is a 404      |
| `messages/*.json`   | This site's copy; keep keys aligned between `vi` and `en`        |

The theme, language and appearance settings and the page shell are in `packages/ui`.

## Scripts

| Script             | Purpose                                        |
| ------------------ | ---------------------------------------------- |
| `bun run check`    | Format, lint, stylelint, types, unit tests     |
| `bun run test:e2e` | Playwright on port 3100 (override with `PORT`) |
