# @xone/studio

Xone Studio: the site where people build agents. Next.js 16 + Mantine UI; depends only on `@xone/contracts` and
`@xone/ui`. All console features are implemented on the current server APIs: overview workbench, agents, toolboxes
(draft, test, OpenAPI import, versions and review), registry (policies, skills with files, prompts and MCP servers),
catalog, ceiling, providers, platform settings, reviews, users, secrets, audit, account settings and password change.

`bun run dev` from the repo root starts it on http://127.0.0.1:3002 together with Chat and the agent server.

| Path              | What it is                                                                  | Access                                   |
| ----------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| `/login`          | Email/password sign-in; sets the HttpOnly session cookie used by `/api/*`   | Public                                   |
| `/`               | Overview workbench: counts, broken agents, drafts, reviews, MCP attention   | Signed in                                |
| `/agents`         | Agent catalog with URL-backed search, filters and sorting                   | Signed in; admins edit or delete         |
| `/agents/new`     | New agent editor                                                            | Admin (`AdminOnly`)                      |
| `/agents/[id]`    | Agent editor with prompts, tools, references, permissions, model and limits | Signed in; admins edit, others read-only |
| `/toolboxes`      | Toolbox list with filters, publication/review state and delete              | Signed in; owners/admins manage          |
| `/toolboxes/new`  | New toolbox draft                                                           | Signed in                                |
| `/toolboxes/[id]` | Toolbox editor: general, sources, operations/import, test, versions/reviews | Owner or admin edits; others read-only   |
| `/registry`       | Registry list with kind tabs, category filter and search                    | Signed in                                |
| `/registry/new`   | New policy, skill, prompt block or MCP server                               | Admin (`AdminOnly`)                      |
| `/registry/[id]`  | Registry editor, skill files, MCP test/reviews and usage                    | Signed in; admins edit                   |
| `/catalog`        | Compiled tool catalog with filters and a detail drawer                      | Signed in                                |
| `/ceiling`        | Permission ceiling policy selector                                          | Signed in views; admins save             |
| `/providers`      | Model provider CRUD with write-only API keys                                | Admin (`AdminOnly`)                      |
| `/settings`       | Persisted platform behavior settings and default permission rules           | Admin (`AdminOnly`)                      |
| `/reviews`        | Admin toolbox review queue with approve/reject decisions                    | Admin (`AdminOnly`)                      |
| `/users`          | Account creation, in-place edit and password reset                          | Admin (`AdminOnly`)                      |
| `/audit`          | Toolbox call audit filters and redacted JSON export                         | Admin (`AdminOnly`)                      |
| `/secrets`        | Write-only per-user secret metadata: create, list and delete                | Signed in (own secrets)                  |

Shell chrome (`app/(workspace)/_components/`) provides grouped role-aware navigation, the mobile drawer, the account
popover with settings/password/logout, the skip link target (`#main-content`), route-change focus and live title
announcement, and the 401 redirect to `/login?next=…`. Role checks in Studio only shape navigation and controls;
the server enforces route policy, ownership and admin checks.

The server requires a signed-in session; the first admin is created at startup from `XONE_BOOTSTRAP_ADMIN_EMAIL` and
`XONE_BOOTSTRAP_ADMIN_PASSWORD` when no accounts exist. The site still binds to localhost by default. `/api/*` is
forwarded to `XONE_SERVER_URL`, else `http://localhost:${XONE_PORT}`, and the server enforces route policy, ownership,
cookie Origin checks and the `Host` allowlist.

## Shared UI conventions (`app/_components/`)

All shared primitives take plain props, use Mantine 9.8.x defaults and the shared `@xone/ui` light/dark theme, and keep
validation in feature libs. Use `@xone/ui` `PageHeader` for page titles and `BaseProviders`/`RootDocument` for chrome.

### Widths

`PageContainer` (`PAGE_WIDTHS`) sets the content frame; all values are max widths in px and lists stay full width:

| Variant    | Max width | Use                                                     |
| ---------- | --------- | ------------------------------------------------------- |
| `full`     | none      | Lists, overview, catalog, full-width pages (`ListPage`) |
| `agent`    | 880       | Agent editor (`EditorPage` default)                     |
| `registry` | 880       | Registry item editor                                    |
| `toolbox`  | 1040      | Toolbox editor (main + aside master-detail)             |
| `form`     | 760       | Small forms such as users and secrets                   |
| `ceiling`  | 640       | Ceiling policy form and small single-column cards       |

Inside capped editors, `EditorGrid` puts main content in 8/12 columns and the aside in 4/12 at `lg`; both stack full
width below `lg`. Short fields pair in Mantine `SimpleGrid cols={{ base: 1, sm: 2 }}`; textareas and collections stay
in the main column.

### Spacing scale (T0/T1/T2)

Mantine spacing tokens in the shared theme resolve to 4px (`xs`), 8px (`sm`), 12px (`md`), 16px (`lg`) and 24px
(`xl`). Components map them to three tiers:

- **T0 — 4px (`xs`)**: label/description/error stacks, inline icon/text gaps, ordered-list control gaps, row action
  gaps.
- **T1 — 8–12px (`sm`/`md`)**: between fields within a `FormSection`, between `CollectionCard`s, `DataTable` cell
  padding (`verticalSpacing="xs"` = 4px vertical, `horizontalSpacing="sm"` = 8px horizontal), toolbar gaps,
  `StickyActionBar` vertical padding (12px).
- **T2 — 16px (`lg`)**: between `FormSection`s, between `EditorPage` header and content, between `EditorGrid`
  columns/rows, page-level `ListPage` stack gaps (12px `md` for list header/toolbar/content, 16px inside editors).

### Badges and colour

`StatusBadge` is the single source for status text and colour; never rely on colour alone:

- readiness: `ready` green / `broken` red
- toolbox review: `pending` yellow, `approved` green, `rejected` red, `superseded` gray
- MCP review: `approved` green, `changed` yellow, `pending` orange
- risk: `read` blue, `write` orange, `destructive` red
- permission action: `allow` green, `ask` yellow, `deny` red
- projection: `published` green, `unpublished` gray, `matches` green, `different` yellow

Badges use Mantine's `variant="light"` semantic colour tokens (`--mantine-color-<color>-light` /
`--mantine-color-<color>-light-color`) so they follow the shared root light/dark scheme; no hardcoded hex values are
used in Studio components. `SaveStatus` repeats its state as text plus colour/icon and uses `role="status"` for
dirty/saving/saved and `role="alert"` for errors.

### Tables, toolbars and action bars

- `DataTable` uses a caption or `aria-label`, `scope="col"` headers, a focusable labelled scroll region
  (`Scrollable <caption> table`), `minWidth` 600px by default, 16px skeleton bars, 4 skeleton rows by default, and
  `verticalSpacing="xs"` / `horizontalSpacing="sm"` density with row borders and hover highlight.
- `ListToolbar` debounces search for 300ms by default, renders filter/sort slots inline, announces active filter
  count in a status region and shows a clear action when filters or search text are active.
- `StickyActionBar` is sticky at the bottom of the editor with 12px top and bottom padding plus
  `env(safe-area-inset-bottom)`, a 1px top border and wrapped groups; content height is the 32px default control plus
  padding (about 57px) and it wraps on narrow screens. `StickyActions` remains as a compatibility alias.
- `ConfirmModal` blocks Escape, outside click, the close button and Cancel while `pending` or an `onConfirm` promise is
  running; `DeleteButton` keeps its `{ name, onConfirm, disabled, pending }` API on top of it.

### Dirty guard and Next 16 navigation blocking

`useDirtyGuard(draft, saved, options?)` compares canonical JSON snapshots (sorted keys), warns on `beforeunload`, and
returns `{ dirty, confirmLeave, guard, onNavigate }`. Next 16 App Router (checked in installed
`next/dist/docs/app/api-reference/components/link.md#blocking-navigation` and `use-router.md`) has no global
`router.events`/history blocker; the supported API is `Link`'s `onNavigate(event)` callback, which can call
`event.preventDefault()` during client-side navigation. Use `guard.onNavigate` on Studio `<Link>` elements and
`guard.guard(action)`/`guard.confirmLeave()` for Studio-owned `router.push`/back/cancel/delete actions. Browser
back/forward outside Studio links is not interceptable through Next navigation hooks; `beforeunload` still guards tab
close/reload. `UnsavedGuard({ dirty })` remains as the boolean compatibility wrapper.

### Light/dark contrast check

`StatusBadge` text/background pairs are Mantine light-variant semantic tokens resolved by the shared theme, and
`SaveStatus`/alerts use per-scheme semantic text variables (`green`, `yellow`, `red`, `dimmed`). Contrast was checked
against the theme's light and dark CSS variables emitted by `@xone/ui` (`BaseProviders`). `StatusBadge` renders
`Badge variant="light"` with palette names, whose resolver reads `--mantine-color-<color>-light` and
`--mantine-color-<color>-light-color`; `packages/ui/src/theme/theme.test.ts` already asserts every palette's light
variant label reaches at least 4.5:1 in both `light` and `dark` schemes (the same test covers body/secondary text and
links), and these components add no hardcoded colours or per-scheme overrides. Keep new UI on these tokens.
