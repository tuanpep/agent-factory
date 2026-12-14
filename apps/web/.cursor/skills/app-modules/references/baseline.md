# Baseline (facts)

**Update when the repo tree changes.**

**Active stage:** `Workspace` — `app/(workspace)/` hosts the AI console; record modules `models` and `deployments`, plus `portal`, `projects` and `playground`.

**Flip to `Workspace`** in the same PR that adds `app/(workspace)/` and at least one of `modules/portal/`, `modules/projects/`, `modules/account/`, or a `modules/<record>/` feature.

## Present now

`app/` (layout, providers, env, `(workspace)/` routes) · `lib/appearance` (density and motion cookies), `lib/i18n`, `lib/query`, `lib/theme` (light and dark schemes, compact and comfortable density) · `modules/{models,deployments,evaluations,personal-settings,playground,portal,projects,ui}` · `messages` (`App`, `Status`, `Console`, `Overview`, `Models`, `Deployments`, `Playground`, `Evaluations`, `Settings`, `PersonalSettings`) · `test-utils/render.tsx` · colocated `*.test.ts(x)` · `cacheComponents` + `partialPrefetching`

## Absent until needed

| Path                | When                          |
| ------------------- | ----------------------------- |
| `app/(workspace)/`  | Signed-in shell               |
| `modules/account/`  | Auth, `apiFetch`              |
| `modules/portal/`   | `usePortal()` records         |
| `modules/projects/` | Catalog, breadcrumbs          |
| `modules/<record>/` | Record routes                 |
| `proxy.ts`          | Redirects/headers last resort |

Normative rules: [placement](placement.md) even if folder missing.

## Write path

| Stage              | Record writes                                       |
| ------------------ | --------------------------------------------------- |
| Starter            | `lib/i18n/actions.ts` only                          |
| Workspace + portal | Portal methods; `actions.ts` when persisting to API |

## Scaffold order (workspace)

`(workspace)` layout → `account`? → `projects`? → `portal`? → first record + routes → `en`/`vi` namespaces. Theme: `lib/theme/`.

## Maintain

Same PR as new `portal/` or `(workspace)/`: update **Active stage** above. Bump Next: bundled upgrade doc + `bun run check` + e2e. New dependency: must not violate [SKILL.md](../SKILL.md) bans. Which ref to edit: [maintain](maintain.md). Portal/auth contracts: [portal](portal.md), [account](account.md).
