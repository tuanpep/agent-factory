# project-binding.md

Studio app only (`apps/studio`). Profile: `next-app`.

Do not apply this binding to `apps/chat`, `apps/server`, or `packages/*`.

## Layout (`fe-next`)

| Field                    | Value                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile                  | `next-app`                                                                                                                                                                      |
| App routes               | `app/`                                                                                                                                                                          |
| Feature modules          | `modules/<feature>/`                                                                                                                                                            |
| Feature UI               | colocated under `modules/<feature>/` (pages, editors, lists)                                                                                                                    |
| Feature logic            | `modules/<feature>/lib.ts` or `modules/<feature>/*-form.ts`                                                                                                                     |
| Feature writes           | browser `client.*` via `modules/lib/client.ts` (no feature `actions.ts` yet)                                                                                                    |
| Shared presentational UI | `modules/components/`; cross-app shared UI in `@xone/ui`                                                                                                                        |
| Feature-agnostic code    | `modules/lib/` (API client, issues, request hooks); i18n request in `i18n/`                                                                                                     |
| Copy                     | `messages/<locale>.json`                                                                                                                                                        |
| Unit tests               | colocated `*.test.ts(x)`                                                                                                                                                        |
| E2E                      | none                                                                                                                                                                            |
| Test wrapper             | none                                                                                                                                                                            |
| Env module               | `app/env.ts` (reads repo-root `.env`)                                                                                                                                           |
| Import alias             | `@/`                                                                                                                                                                            |
| Do not add               | `src/`, `pages/`, root `components/`, `hooks/`, `services/`, `middleware.ts` on Next.js 16+ (proxy lives in `proxy.ts`), enterprise `api/`/`data/`/`domain/`/`ui` slice folders |
| Product                  | Agents-factory Studio console. Shape: `fe-next` `references/principles.md`. Foundation only (auth, shell, client, i18n); feature screens not present yet                        |

## Commands

Package manager: `bun`. Run from `apps/studio` unless noted.

| Field       | Value                                                          |
| ----------- | -------------------------------------------------------------- |
| dev         | `bun run --cwd apps/studio dev` (or root `bun run dev:studio`) |
| check       | `bun run check`                                                |
| typecheck   | `bun run typecheck`                                            |
| lint        | `bun run lint`                                                 |
| unit        | `bun run test`                                                 |
| e2e         | none                                                           |
| i18n verify | `bun run test` (covers `messages/messages.test.ts`)            |

## Git (repository Git policy / `AGENTS.md`)

| Field                 | Value                                                                |
| --------------------- | -------------------------------------------------------------------- |
| Workflow model        | `github-flow`                                                        |
| Default branch        | `main`                                                               |
| Feature branch prefix | `feat/`                                                              |
| Commit format         | `conventional` (`type(scope): summary`; scope `studio` for this app) |
| PR merge method       | squash                                                               |
| Protected branches    | `main`                                                               |

## UI (`fe-ui` + `fe-mantine`)

| Field         | Value                                                                       |
| ------------- | --------------------------------------------------------------------------- |
| Library       | `@mantine/core` / `@mantine/hooks` (9.8.x; MCP `@mantine/mcp-server` 9.9.x) |
| Styles        | Mantine defaults; CSS modules only when layout needs them                   |
| Icons         | named imports from `@tabler/icons-react`                                    |
| Shared chrome | `@xone/ui` (`PageHeader`, `RootDocument`, i18n helpers)                     |
| Screen UX     | `@fe-ui` patterns; map widgets to Mantine via `@fe-mantine`                 |

## Data and URL state

| Field             | Value                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Server state      | custom hooks in `modules/lib/use-request.ts` (`useLoad`, `useAction`); not TanStack Query                                                |
| API client        | `modules/lib/client.ts` (`@xone/contracts/client`, cookie session via `/api` rewrite)                                                    |
| Providers         | `app/layout.tsx` → `@xone/ui` `RootDocument`                                                                                             |
| Router            | `next-app`                                                                                                                               |
| Search update API | `useSearchParams` / `useRouter` from `next/navigation` (no `nuqs`)                                                                       |
| Parsers           | keep in the feature module when needed                                                                                                   |
| History           | `replace` while editing filters                                                                                                          |
| Write door        | `client.*` calls; Next `proxy.ts` forwards `/api/*` to the agent server                                                                  |
| Editor session    | keep open drafts in component/`useState` (or a feature helper) until save; persisted definitions live on the agent server via `client.*` |

## Forms (`fe-forms`)

| Field           | Value                                                                      |
| --------------- | -------------------------------------------------------------------------- |
| Form library    | controlled React state (`useState`); not `@mantine/form`                   |
| Schema          | contracts schemas (`@xone/contracts/*`) + feature `*-form.ts` / `lib.ts`   |
| Schema path     | `modules/<feature>/lib.ts` or `modules/<feature>/*-form.ts`                |
| Client resolver | none                                                                       |
| Server          | agent server validates; Studio maps API errors via `modules/lib/issues.ts` |

## i18n (`fe-i18n`)

| Field           | Value                                                         |
| --------------- | ------------------------------------------------------------- |
| Library         | `next-intl` (request config via `@xone/ui/i18n/request`)      |
| Routing         | cookie, no `[locale]` segment                                 |
| Cookie          | `DX_LOCALE`                                                   |
| Files           | `messages/<locale>.json`                                      |
| Default locale  | `vi`                                                          |
| Shipped locales | `vi`, `en`                                                    |
| Client hook     | `useTranslations`                                             |
| Server          | `getTranslations` from `next-intl/server`                     |
| Verify          | same keys in every shipped file (`messages/messages.test.ts`) |

## Testing (`fe-testing`)

| Field          | Value                                                      |
| -------------- | ---------------------------------------------------------- |
| Runner         | Vitest (`bun run test`)                                    |
| E2E            | none                                                       |
| Queries        | prefer `getByRole` when adding component tests             |
| Mock boundary  | `modules/lib/client.ts` / contracts `Client`, not UI hooks |
| Colocated spec | yes for lib and form modules                               |

## Security (`fe-security`)

| Field           | Value                                                                               |
| --------------- | ----------------------------------------------------------------------------------- |
| Auth            | HttpOnly `xone_session` cookie; `AuthGate` + `modules/lib/client.ts` 401 → `/login` |
| Redirect params | same-origin relative `next` only                                                    |
| Env             | `app/env.ts`; no browser secrets; `/secrets` is write-only metadata                 |
| Host checks     | `proxy.ts` + `XONE_ALLOWED_HOSTS` / `@xone/contracts/hosts`                         |
