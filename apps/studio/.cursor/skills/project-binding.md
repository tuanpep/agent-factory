# project-binding.md

Studio app only (`apps/studio`). Profile: `next-app`. FE DevKit: `0.8.0`.

Do not apply this binding to `apps/chat`, `apps/server`, or `packages/*`.

## Deviations from FE DevKit `next-app` defaults

The binding wins over generic kit defaults. These deviations are intentional (see `docs/proposals/studio-console.md`):

| Topic         | Kit default                             | Studio decision                                                                                                                                                               |
| ------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature paths | `modules/<feature>/components` + `lib/` | Flat `modules/<feature>/` UI, `modules/<feature>/lib.ts` or `*-form.ts`; shared chrome in `modules/components/`; feature-agnostic code in `modules/lib/`                      |
| Server state  | TanStack Query                          | Custom keyed cache in `app/_lib/use-request.ts` (`useResource`, `useAction`); feature loaders and mutations in `app/(workspace)/<feature>/_lib/queries.ts`; no TanStack Query |
| Forms         | `@mantine/form` when Mantine            | Controlled React state validated by contracts schemas in `modules/*/lib.ts` / `*-form.ts`; no `@mantine/form`                                                                 |
| URL state     | `nuqs` when installed                   | `useSearchParams` / `useRouter().replace` from `next/navigation`; parsers in feature libs; no `nuqs`                                                                          |
| Tests         | Vitest + Playwright                     | Vitest with jsdom + Testing Library component tests mirroring `@xone/ui`; Playwright smoke against the seeded server in `e2e/`                                                |
| Writes        | feature `actions.ts`                    | Browser `client.*` only in `_lib/queries.ts` via `app/_lib/client.ts`; no feature `actions.ts` for now                                                                        |

## Layout (`fe-next`)

| Field                    | Value                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile                  | `next-app`                                                                                                                                                                                                                |
| App routes               | `app/`                                                                                                                                                                                                                    |
| Feature modules          | `modules/<feature>/`                                                                                                                                                                                                      |
| Feature UI               | colocated under `modules/<feature>/` (pages, editors, lists)                                                                                                                                                              |
| Feature logic            | `modules/<feature>/lib.ts` or `modules/<feature>/*-form.ts`                                                                                                                                                               |
| Feature writes           | browser `client.*` via `app/(workspace)/<feature>/_lib/queries.ts` and `app/_lib/client.ts` (no feature `actions.ts` yet)                                                                                                 |
| Shared presentational UI | `modules/components/`; cross-app shared UI in `@xone/ui`                                                                                                                                                                  |
| Feature-agnostic code    | `modules/lib/` (API client, issues, request hooks); i18n request in `i18n/`                                                                                                                                               |
| Copy                     | `messages/<locale>.json`                                                                                                                                                                                                  |
| Unit tests               | colocated `*.test.ts(x)`                                                                                                                                                                                                  |
| E2E                      | `e2e/` (Playwright smoke against the seeded server)                                                                                                                                                                       |
| Test setup               | `test/setup.ts` (jsdom stubs, jest-dom, cleanup)                                                                                                                                                                          |
| Test wrapper             | `test/render.tsx` (`NextIntlClientProvider` with merged `@xone/ui` + Studio messages, `BaseProviders`)                                                                                                                    |
| Env module               | `app/env.ts` (reads repo-root `.env`)                                                                                                                                                                                     |
| Import alias             | `@/`                                                                                                                                                                                                                      |
| Do not add               | `src/`, `pages/`, root `components/`, `hooks/`, `services/`, `middleware.ts` on Next.js 16+ (proxy lives in `proxy.ts`), enterprise `api/`/`data/`/`domain/`/`ui` slice folders                                           |
| Product                  | Xone Studio configuration/admin console, rebuilt per `docs/proposals/studio-console.md` on `fe-next` placement. Current shell: auth, shell, client, i18n, shared components; feature screens land per the proposal phases |

## Commands

Package manager: `bun`. Run from `apps/studio` unless noted.

| Field       | Value                                                          |
| ----------- | -------------------------------------------------------------- |
| dev         | `bun run --cwd apps/studio dev` (or root `bun run dev:studio`) |
| check       | `bun run check`                                                |
| typecheck   | `bun run typecheck`                                            |
| lint        | `bun run lint`                                                 |
| unit        | `bun run test`                                                 |
| e2e         | `bun run test:e2e` (Playwright smoke, seeded server)           |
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

| Field             | Value                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server state      | custom keyed cache/hooks in `app/_lib/use-request.ts` (`useResource`, `useAction`); feature loaders and mutations in `app/(workspace)/<feature>/_lib/queries.ts`; not TanStack Query |
| API client        | `app/_lib/client.ts` (`@xone/contracts/client`, cookie session via `/api` rewrite); imported only by `_lib/queries.ts`, auth and login                                               |
| Providers         | `app/layout.tsx` → `@xone/ui` `RootDocument`                                                                                                                                         |
| Router            | `next-app`                                                                                                                                                                           |
| Search update API | `useSearchParams` / `useRouter` from `next/navigation` (no `nuqs`)                                                                                                                   |
| Parsers           | keep in the feature module when needed                                                                                                                                               |
| History           | `replace` while editing filters                                                                                                                                                      |
| Write door        | `_lib/queries.ts` mutations; Next `proxy.ts` forwards `/api/*` to the agent server                                                                                                   |
| Editor session    | keep open drafts in component/`useState` (or a feature helper) until save; persisted definitions live on the agent server via `_lib/queries.ts`                                      |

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

| Field          | Value                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Runner         | Vitest (`bun run test`) with `environment: "jsdom"` and `test/setup.ts`; pure tests may use `@vitest-environment node`                |
| E2E            | Playwright (`bun run test:e2e`) smoke against the seeded server fixture in `apps/server/test/fixtures/chat-server.ts`; not in `check` |
| Component test | Testing Library via `test/render.tsx` wrapper; `node` must be on PATH (jsdom does not start under Bun; see `packages/ui/AGENTS.md`)   |
| Queries        | prefer `getByRole` when adding component tests                                                                                        |
| Mock boundary  | `app/_lib/client.ts` / contracts `Client`, not UI hooks                                                                               |
| Colocated spec | yes for lib and form modules                                                                                                          |

## Security (`fe-security`)

| Field           | Value                                                                               |
| --------------- | ----------------------------------------------------------------------------------- |
| Auth            | HttpOnly `xone_session` cookie; `AuthGate` + `modules/lib/client.ts` 401 → `/login` |
| Redirect params | same-origin relative `next` only                                                    |
| Env             | `app/env.ts`; no browser secrets; `/secrets` is write-only metadata                 |
| Host checks     | `proxy.ts` + `XONE_ALLOWED_HOSTS` / `@xone/contracts/hosts`                         |
