# @xone/web

Next.js 16 + Mantine UI for the expense agent. Depends only on `@xone/contracts`.

Run `bun install` and `bun run dev` from the repo root: that starts this app on http://localhost:3000 and the agent
server together.

## Pages

| Path           | What it is                                                                              |
| -------------- | --------------------------------------------------------------------------------------- |
| `/`            | Expense agent console (`modules/agent/`): start runs, follow events, approve tool calls |
| `/preferences` | Language, color mode, density and motion (`modules/personal-settings/`)                 |

## Configuration

The app reads the repo root `.env` (the scripts pass `--env-file=../../.env`), the same file as the agent server.
The browser always calls `/api/*`; Next.js forwards it to the agent server (`next.config.ts`, `app/env.ts`):

- `XONE_SERVER_URL`, if set, else `http://localhost:${XONE_PORT}` (default port 3001).

No secret reaches the browser.

## Layout

| Path                                 | Owns                                                             |
| ------------------------------------ | ---------------------------------------------------------------- |
| `app/`                               | Thin routes, root layout, providers, error and not-found pages   |
| `modules/agent/`                     | Agent console; `lib/run-state.ts` folds server events into views |
| `modules/ui/`                        | Workspace shell (header, navigation), page header, status screen |
| `lib/i18n/`                          | Locales (Vietnamese default, English), cookie `DX_LOCALE`        |
| `lib/appearance/`                    | Density and motion cookies                                       |
| `lib/theme/`, `theme.ts`, `antd.css` | Mantine themed from Ant Design token names                       |
| `messages/*.json`                    | Copy; keep keys aligned between `vi` and `en`                    |

See [UI-COMPONENTS.md](UI-COMPONENTS.md) for the themed component catalog. Third-party sources are listed in
`THIRD_PARTY_NOTICES.md`.

## Scripts

| Script             | Purpose                                        |
| ------------------ | ---------------------------------------------- |
| `bun run check`    | Format, lint, stylelint, types, unit tests     |
| `bun run test:e2e` | Playwright on port 3100 (override with `PORT`) |
