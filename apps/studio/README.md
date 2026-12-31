# @xone/studio

Yellow Duck Studio: the configuration and administration console for building agents and the parts they share. Next.js 16 +
Mantine UI; depends only on `@xone/contracts` and `@xone/ui`.

`bun run dev` from the repo root starts it on http://127.0.0.1:3002 together with Chat and the agent server.

| Path                                              | What it is                                                                                                              |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `/login`                                          | Email/password sign-in; sets the HttpOnly session cookie used by `/api/*`                                               |
| `/`                                               | Overview workbench: counts, runs, spend, broken agents, toolbox drafts, pending reviews, role-aware shortcuts           |
| `/agents`, `/agents/new`, `/agents/[id]`          | Agents list (search/filter/sort in URL) and workbench (`?tab=`, see below); creating is admin                           |
| `/toolboxes`, `/toolboxes/new`, `/toolboxes/[id]` | Toolboxes list and tabbed editor (`?tab=general\|auth\|sources\|operations\|test\|versions\|changes\|settings`, `?op=`) |
| `/registry`, `/registry/new`, `/registry/[id]`    | Registry list with kind tabs (`?kind=policy\|guardrail\|skill\|prompt`) and per-kind editors; admin writes and files    |
| `/catalog`, `/catalog/[tool]`                     | Compiled tool catalog with `?q=`/`?category=` server filters and read-only detail route                                 |
| `/providers`, `/providers/new`, `/providers/[id]` | Admin multi-model provider list and editor with write-only API keys                                                     |
| `/providers/profiles`                             | Admin model profiles that routing rules may select                                                                      |
| `/users`, `/users/new`, `/users/[id]`             | Admin user list and editor with inline password reset                                                                   |
| `/secrets`, `/secrets/new`                        | Own write-only secret metadata list and upsert route                                                                    |
| `/reviews`                                        | Redirects to `/admin/approvals`                                                                                         |
| `/admin/approvals`                                | Admin approval queue for agent releases, toolbox reviews and library changes                                            |
| `/ceiling`                                        | Policy ceiling form; both roles view, admins save                                                                       |
| `/ceiling/guardrails`                             | Admin platform guardrails                                                                                               |
| `/audit`                                          | Admin toolbox-call audit export with URL filters (`from`, `to`, `toolboxID`, `runID`, `limit`)                          |
| `/audit/auth`, `/audit/config`                    | Admin sign-in and configuration audit                                                                                   |
| `/audit/runs`                                     | Run investigation; contributors see their own runs                                                                      |
| `/settings`                                       | Admin single sign-on                                                                                                    |

Design language: `docs/proposals/studio-design-language.md`. Navigation: `docs/proposals/studio-redesign.md`.

The sidebar has 12 destinations. Some hold several routes as tabs, defined once in `app/_lib/areas.ts`: Tools
(Toolboxes, Catalog), Models (Providers, Model profiles), Limits (Permission ceiling, Platform guardrails) and Settings
(Single sign-on and the three audit logs). Security, Secrets, Connections, Sessions and Access tokens are the tabs of
Account settings, opened from the account menu. A new route in an area goes in that list, so the tabs, the active
sidebar item and the command palette agree.

The header quick switch (Ctrl/⌘ K) opens an accessible command palette (`app/(workspace)/_components/palette/`) over
role-filtered pages, agents, toolboxes, registry items and compiled catalog tools, loading the existing list endpoints
lazily. Detail screens link related records: agent tool cards to toolbox versions, catalog tools to their source
toolbox, registry usage and toolbox rollback impact to agents, and Overview attention shortcuts
to filtered lists.

## Roles and writes

Roles are enforced by the server; hiding or disabling UI is UX only. Signed-in users of both roles can view Overview,
Agents, Toolboxes, Library (registry), Catalog, the permission ceiling, their own Runs and their own account pages.
Contributors have read-only Agents and Library screens and no admin navigation; they manage and validate their own toolbox drafts and submit them for review. Admins
create, edit and delete agents and registry items; publish and roll back admin-owned or legacy toolboxes and
approve/reject contributor submissions; and manage Providers, Approvals, Users and Audit. Writes use the browser
`client.*` from the single `app/_lib/client.ts` door, never a feature `actions.ts`.

The server requires a signed-in session; the first admin is created at startup from `XONE_BOOTSTRAP_ADMIN_EMAIL` and
`XONE_BOOTSTRAP_ADMIN_PASSWORD` when no accounts exist. The site still binds to localhost by default. `/api/*` is
forwarded to `XONE_SERVER_URL`, else `http://localhost:${XONE_PORT}`, and the server enforces route policy, ownership,
cookie Origin checks and the `Host` allowlist. Secret values and provider keys are write-only and never rendered.

## Commands and tests

Run from this package unless noted:

- `bun run dev` (or root `bun run dev:studio`) — Next dev server on http://127.0.0.1:3002.
- `bun run build`, `bun run start` — production build and start (uses the repo-root `.env`).
- `bun run test` — Vitest unit and component tests. Component tests use jsdom through `test/setup.ts` and
  the `test/render.tsx` wrapper (merged `@xone/ui` + Studio messages, `BaseProviders`, optional `locale: "en" | "vi"`);
  pure tests may opt into `@vitest-environment node`. `node` must be on PATH because jsdom does not start under Bun.
  `messages/messages.test.ts` keeps `en.json` and `vi.json` key parity. Never run `bun test` from the repo root.
- `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run stylelint` — static checks.
- `bun run check` — runs format check, lint, stylelint, typecheck and tests in order.

## Shared UI conventions (`app/_components/`)

All shared primitives take plain props, use the shared `@xone/ui` Ant-on-Mantine light/dark theme, and keep
validation in feature libs. Use `@xone/ui` `PageHeader` for page titles and `BaseProviders`/`RootDocument` for chrome.
Lists are full width and sit on the page (no wrapping Card). Primary entities open on routes, not drawers or list-side
forms.

### Workbench frame

`workbench-frame.tsx` is the page shared by agents, library items and toolboxes: header, status line, one
primary action, an overflow menu and at most five tabs (Build, Test, Release, Operate, Settings). It holds no rules of
any type, so a feature passes them in and keeps its own form, dirty guard, dialogs and conflict handling:

```tsx
<form onSubmit={save} onKeyDown={saveShortcut}>
  <WorkbenchFrame
    title={name}
    health={<Badge />}
    status="v2 is live · v3 is not live yet"
    saveStatus={{ state: saveState, error }}
    primary={{ label: "Save draft", submit: true }} // chosen by state; omit when nothing is waiting
    menu={{ export: {...}, copy: {...}, delete: {...} }}
    tabs={{ value: tab, onChange: setTab, groups: { build: [{ value: "editor", label, count, content }] } }}
    notices={alerts}
    aside={{ label: "Try it", content }} // optional side panel, beside the content from 75em
  />
</form>
```

Each tab holds sections. A section's `value` is what the feature keeps in `?tab=`, so existing links keep working; a tab
with several sections shows a segmented control, a type shows only the tabs it gives sections to, and `count` adds a red
badge. Leave `tabs` out for a new item and pass `children`. On desktop the header row stays visible while scrolling.

The agent workbench keeps the old `?tab=` values as section names: `editor` and `effective` (Build), `tests`, `test`,
`comparison` and `scores` (Test), `versions` and `changes` (Release), `runs`, `triggers` and `memory` (Operate) and
`maintainers` (Settings). Triggers and stored memories are admin-only on the server, so others do not get them. From
75em, "Try it" and "What will run" sit beside Build.

### Release

`app/_components/release` is the one release view: `ReleaseTimeline` (the draft, then every version, with what is live
marked and labels on their versions; actions in a row menu, hashes behind "Details"), `ReleaseDiff`, and
`ChangeRequests`. None of them holds a type's rules. Each feature passes the data, the actions this person may take and
the words for their effect; agents and library items share `maintainedChanges` for their change requests.

The header is where something is published: an agent's dialog takes the changelog, a toolbox's shows the diff, the
version bump and the note, or sends the draft for approval. Publishing an unchanged item again is an action on the
draft. Library labels are moved from a version's menu, and `?tab=labels` opens the versions.

### Widths

`PageContainer` (`PAGE_WIDTHS`) sets the content frame; all values are max widths in px and lists stay full width:

| Variant    | Max width | Use                                                     |
| ---------- | --------- | ------------------------------------------------------- |
| `full`     | none      | Lists, overview, catalog, full-width pages (`ListPage`) |
| `agent`    | 880       | `EditorPage` default                                    |
| `registry` | 880       | Library item workbench                                  |
| `toolbox`  | 1040      | Toolbox editor (main + aside master-detail)             |
| `form`     | 760       | Small forms such as users and secrets                   |
| `ceiling`  | 640       | Ceiling policy form and small single-column cards       |

Inside capped editors, `EditorGrid` puts main content in 8/12 columns and the aside in 4/12 at `lg`; both stack full
width below `lg`. Short fields pair in Mantine `SimpleGrid cols={{ base: 1, sm: 2 }}`; textareas and collections stay
in the main column.

### Spacing scale (T0/T1/T2)

Mantine spacing tokens in the shared theme resolve to 4px (`xs`), 8px (`sm`), 12px (`md`), 16px (`lg`) and 24px
(`xl`). Components map FE DevKit tiers onto that grid:

- **T0 — 8px (`sm`)**: same visual unit — label to control, icon to text, fields in one cluster, toolbar gaps, row
  action gaps. `xs`/`md` stay intra-component micro steps.
- **T1 — 16px (`lg`)**: related blocks — page header to toolbar, fields within a `FormSection`, `ListPage` stack,
  `EditorPage` header to content, `EditorGrid` columns.
- **T2 — 24px (`xl`)**: sections — between `FormSection`s and unrelated page regions.

`DataTable` keeps compact cell padding (`verticalSpacing="xs"`, `horizontalSpacing="sm"`). `StickyActionBar` keeps
12px vertical padding plus `env(safe-area-inset-bottom)`.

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
