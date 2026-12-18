# Design: Studio layout and UI/UX redesign (configuration admin console)

Status: superseded for the rebuild by [studio-console.md](studio-console.md) (2026-12-18, after commit `5ad2308`
stripped Studio to a shell). Kept as design input and historical record; the earlier redesign issues are closed.
Form UX companion design: [studio-forms-ux.md](studio-forms-ux.md) remains the detailed field/interaction reference.

## Decision needed

Approve a phased redesign of `apps/studio` as the configuration/admin console: grouped navigation, an overview home,
shared layout and form primitives, split editors, a small read cache, and an accessibility/i18n pass.

No server contract change is needed for phases 1-5. If a list needs server-side paging/filtering later, it starts in
`packages/contracts` and `apps/server/src/auth/policy.ts` (default-deny), with a thin handler and tests.

## Problem

Studio grew feature by feature. Each phase added a route and a large client component; the shell and page patterns
never got a second pass. Current evidence:

- **Duplicate shells, flat navigation.** `apps/studio/modules/shell.tsx` (287 lines) reimplements `@xone/ui`'s
  `WorkspaceShell` (`packages/ui/src/components/workspace-shell.tsx`, 234 lines), which no app imports. Studio nav is
  one flat list of 9 links (`shell.tsx:49-66`) mixing authoring (`Agents`, `Toolboxes`, `Catalog`, `Registry`),
  governance (`Ceiling`, admin `Reviews`/`Users`/`Audit`) and account (`Secrets`); `Catalog` and `Registry` share
  `IconBooks`; admin links are appended at the end without separation. Root `/` simply redirects to `/agents`
  (`next.config.ts:26-28`): there is no overview, no search/quick switch, and no place that surfaces what needs
  attention (broken agents, pending reviews, changed MCP definitions, unpublished drafts).
- **Inconsistent page scaffolding.** Every list and editor repeats `Stack ... maw={720|880|1000|1080} mx="auto"`, a
  hand-rolled `Breadcrumbs`, a `Card` + `Table`, and bespoke empty/loading/error handling. There are no route-level
  `loading.tsx` or `error.tsx` under `app/(workspace)`, only root `app/error.tsx`.
- **Editors are monoliths.** `modules/toolboxes/toolbox-editor.tsx` is 1,623 lines in one component: 20+ `useState`
  hooks, four `useAction` instances, and one long `Stack` of Cards containing header, conflict, published hash,
  review, identity, API source, credentials, operations, OpenAPI import, draft test, versions, rollback, version
  detail and review history. Several fields are raw JSON textareas (`parameters`, `fixedQuery`, `arguments`).
  `agent-editor.tsx` (339 lines + `tool-fields.tsx` 235 + `rules-editor.tsx` 93) and
  `registry/item-editor.tsx` (318 lines) follow the same single-column, save-at-bottom pattern. None guard against
  losing unsaved edits.
- **Ad-hoc data loading.** `modules/lib/use-request.ts` fetches on mount with no cache or invalidation; `AgentPage`
  fires 5 requests and `ToolboxPage` 3 on every open; list pages fetch complete arrays and filter in memory
  (`agent-list`, `toolbox-list`, `registry-list`). Only registry `kind` and catalog filters exist, and catalog
  search/category are component state (lost on navigation/reload).
- **Visual/system gaps.** Theme lives in `@xone/ui` (Mantine 9.x + Ant-derived tokens), but Studio forces light
  (`root-document.tsx` `ColorSchemeScript defaultColorScheme="light"`, while Chat uses `"auto"`), even though
  `SettingsDialog` offers light/dark/auto. Status colours (`reviewStateColor` in `toolboxes/review.ts`, green/red
  badges) and risk/permission representations are defined per component. No Studio CSS modules or layout tokens.
- **Accessibility and responsive behaviour unchecked.** `AppHeader` has a skip link and `Shell` sets
  `aria-current`, but route changes do not move focus or announce the page, tables omit captions/scopes, forms have
  no error summary/focus, and tables only rely on horizontal scroll on small screens.
- **Tests cover logic only.** Studio has pure tests (`*-form.test.ts`, `review.test.ts`, `toolbox-diff.test.ts`,
  `lib.test.ts`, `messages.test.ts`, `proxy.test.ts`) and no component tests; `vitest.config.ts` has no jsdom
  environment. i18n parity is enforced by `messages.test.ts` over `en.json`/`vi.json`.
- **Asset fragility.** The 1,623-line editor concentrates all editor state, making every change risky and
  review-heavy.

## Goals

- Clear information architecture for the two Studio roles (contributor, admin): Build / Govern / Account areas, plus
  an overview that shows what needs attention.
- One shell and one set of layout primitives for every route, with consistent header, breadcrumbs, page width,
  loading, empty and error states.
- Editors that are navigable (sections/tabs), safe (dirty guard, sticky actions, error summary) and smaller (one
  concern per module).
- Search, filtering and URL-persisted state on every list; consistent status/risk/review badges.
- Shared data hooks with caching/invalidation and route skeletons; no redundant fetch bursts.
- Accessible, keyboard-friendly and responsive at 320-1440px, in English and Vietnamese, light and dark.
- All security and role invariants preserved (see below).

## Non-goals

- No change to the agent runtime, server storage, permissions, or review rules; no new API surface unless a concrete
  list needs server-side paging/filtering (then contracts-first).
- No new UI library or design system; stay on Mantine 9.x + `@xone/ui` tokens (`mantine` MCP docs are the API
  source before component code).
- No redesign of Xone Chat beyond shared `@xone/ui` changes required to avoid regressions; Chat's own shell migration
  is out of scope.
- No new authoring features beyond the redesign; no new E2E framework unless requested (component tests with jsdom
  plus real-server manual checks).
- Nothing that weakens auth, role enforcement, write-only secrets, host/origin checks or CSP/security headers.

## Information architecture

Sidebar sections, in order, with role filtering unchanged (nav hiding is UX only; server enforces):

| Group    | Item      | Route                                             | Role               | Notes                                         |
| -------- | --------- | ------------------------------------------------- | ------------------ | --------------------------------------------- |
| Overview | Overview  | `/`                                               | both               | Replaces `/` -> `/agents` redirect.           |
| Build    | Agents    | `/agents`, `/agents/new`, `/agents/[id]`          | both (edit admin)  | Same server rules as today.                   |
| Build    | Toolboxes | `/toolboxes`, `/toolboxes/new`, `/toolboxes/[id]` | both (owner/admin) | Draft + review flow.                          |
| Build    | Registry  | `/registry?kind=...`, `/registry/new`, `/[id]`    | both               | Policies, skills, MCP servers, prompt blocks. |
| Build    | Catalog   | `/catalog`                                        | both               | Compiled tool catalog.                        |
| Govern   | Ceiling   | `/ceiling`                                        | both               | Policy ceiling.                               |
| Govern   | Reviews   | `/reviews`                                        | admin              | Pending review queue.                         |
| Govern   | Users     | `/users`                                          | admin              | User management.                              |
| Govern   | Audit     | `/audit`                                          | admin              | Audit export.                                 |
| Account  | Secrets   | `/secrets`                                        | both               | Own write-only credentials.                   |

- Header: breadcrumbs and page title live in main content via `PageHeader`; the sidebar footer shows the signed-in
  user's avatar and info. Clicking it opens a popover with Settings (appearance/language) and Log out; Settings opens
  the settings dialog. Do not duplicate the language selector.
- Overview content (existing endpoints only): broken agents (`GET /api/agent-specs` errors), pending reviews for
  admins (`GET /api/toolbox-reviews?state=pending`), unpublished/changed toolbox drafts (`GET /api/toolboxes`
  summary fields), MCP definitions needing review (`GET /api/registry?kind=mcp` + reviews as needed), counts linking
  to each area, quick actions (`New agent`, `New toolbox`). Contributor view omits admin-only data and requests.
- Nav visual: grouped with section labels and distinct icons per item (fix `Catalog`/`Registry` sharing
  `IconBooks`); collapsed rail keeps tooltips; persisted key stays `console-nav-collapsed`; active detection
  unchanged (`isActive`).

## Layout and visual system

- Keep Mantine defaults and the `@xone/ui` theme. Add a small Studio token set: full-width pages for lists, catalog
  and overview (content fills the AppShell main area with its padding); editor and form pages cap their content width
  so fields stay readable (agent/registry editors ~880px, toolbox editor ~1040px, small forms ≤760px, ceiling ~640px),
  section/card spacing, table density, sticky action bar height, badge styles.
- Centralize existing status colour semantics as a presentational `StatusBadge`: readiness (ready/broken), review
  state (from `reviewStateColor`), risk (read/write/destructive), permission default (allow/ask/deny).
- Page template: `PageHeader` (breadcrumbs, title, meta, actions) then content; remove per-page `maw`/`mx`
  duplication via `PageContainer` width variants.
- Dark mode: align with `@xone/ui` and `SettingsDialog` by applying the decision recorded in the decision issue (either
  `defaultColorScheme="auto"` in `RootDocument` or a documented light-only choice for this redesign).
- Forms: shared `EditorPage`/`FormSection`, `FieldIssueSummary` (lists `Issues` with field anchors), `StickyActionBar`
  (save/validate/publish actions + dirty/saved state), `SaveStatus`, `JsonField` (validated JSON textarea with error),
  `PairsEditor`, `SchemaParamsEditor`, `CollectionEditor`, `OrderedList`, `SectionNav`, `useDirtyGuard` (dirty guard),
  `ConfirmModal` (generalize `DeleteButton`), `EmptyState`. Full field/interaction design:
  [studio-forms-ux.md](studio-forms-ux.md).
- Lists: shared `ListToolbar` (search, filters, sort, active count) and `DataTable` (columns, empty state, loading
  skeleton, pagination) with Mantine `Table` semantics; URL state through `useSearchParams` + `router.replace` for
  query/filters/sort/page; small screens scroll the labelled table container (card stacks only where a table is
  unusable).
- Editor layout: desktop two-pane or tabs/section navigation; single column below `sm`; sticky action bar; section
  anchors; error summary focused on failed save.
- Loading/error: route `loading.tsx` skeletons per area; segment `error.tsx` based on `RouteError` with retry;
  replace full-page `LoadState` spinners with in-content skeletons and error alerts.

## Data layer

- Replace per-component `useLoad` calls with a small typed resource layer in `apps/studio/modules/lib` (client cache
  keyed by resource/params, request dedupe, explicit invalidation after mutations, background refresh) or a provider
  holding the shared catalogs (`registry`, `agents`, `toolboxes`, `catalog.categories`). `client`
  (`@xone/contracts` typed `Client`) stays the only API boundary; `AuthGate` stays as is.
- Mutations invalidate the affected keys and keep in-view feedback. No request loops: stable hook dependencies/keys.
- Prefer existing query parameters: `GET /api/catalog/tools` (`q`, `category`), `GET /api/catalog/categories`,
  `GET /api/registry` (`kind`, `category`), `GET /api/toolbox-reviews` (`state`).
- New server endpoints only if a list needs server-side paging/filtering that existing endpoints do not provide:
  contracts route in `packages/contracts/src/api.ts`, classification in `apps/server/src/auth/policy.ts`
  (default-deny), thin handler, tests; update `apps/chat/lib/api-access.ts` only if Chat calls it.

## Accessibility, responsive, i18n

- Route change: focus `#main-content` (or the page heading) and announce the page title; keep the skip link.
- Keyboard/focus audit for sidebar, mobile drawer, settings modal, delete/confirm modals, tabs, error summary.
- Table semantics: `caption`/`aria-label`, `scope="col"`, no click-only rows.
- Contrast for badges/status text in light and dark; respect reduced motion.
- Responsive checks at 320px, 768px, 1280px; sidebar drawer below `sm`; toolbar wraps; tables scroll with labelled
  container; sticky bars do not cover content on small screens.
- i18n: all new copy in `messages/en.json` and `messages/vi.json`; `messages.test.ts` passes; Vietnamese wording
  reviewed; keep keys namespaced by area; metadata titles intact.

## Security and role invariants (must not regress)

- Role rules stay server-enforced; UI uses `modules/toolboxes/review.ts` helpers (`isAdmin`, `ownsToolbox`,
  `canManageToolbox`, `canDirectPublish`, `canRollback`, `canSubmit`, `canApprove`) and `AdminOnly`. Hidden nav and
  controls are UX only.
- Secrets stay write-only: `client.secret.*`; `/secrets` shows metadata only; never render secret values; toolbox
  credential editors show secret references only.
- Keep `proxy.ts` Host/Origin refusal, `next.config.ts` `/api` rewrite and security headers intact.
- Forms validate with `@xone/contracts` schemas in `modules/*/lib` (`*-form.ts`, `review.ts`, `issues.ts`), not in
  components; pure logic stays tested.
- `apps/studio` imports only `@xone/contracts` and `@xone/ui` (plus framework dependencies).

## Testing strategy

- Pure logic: keep/extend `*-form.test.ts`, `review.test.ts`, `toolbox-diff.test.ts`, `messages.test.ts`; new
  filtering/sorting/URL-state helpers tested as pure functions.
- Component tests: add jsdom environment + testing-library setup for Studio vitest (mirror `@xone/ui` setup; `node`
  must be on PATH for jsdom), covering shared primitives (`DataTable`, `StickyActionBar`, `JsonField`,
  `FieldIssueSummary`, dirty guard, `StatusBadge`), shell navigation/role filtering, overview rendering by role, and
  editor state transitions that are pure.
- Integration: run Studio against the real server (`bun run dev`) for manual per-phase checks recorded in issue
  notes; keep `bun run check` and package tests passing. Avoid mocks per repository testing rules.

## Delivery phases

Each phase is a child issue with concrete acceptance criteria and blocking dependencies:

1. Phase 1: Shell consolidation, grouped navigation and Overview home.
2. Phase 2: Shared Studio UI primitives and visual tokens (blocked by the decision issue and Phase 1).
3. Phase 3: Rebuild list and lookup surfaces.
4. Phase 4: Refactor Studio editors into sectioned modules.
5. Phase 5: Studio data layer, route loading/error states and request hygiene.
6. Phase 6: Accessibility, responsive, i18n and visual QA pass.
7. Phase 7 (stretch): Command palette / quick switch and cross-entity links.

## Open questions to settle with owners

1. Product owner: should Studio support dark mode now (aligning `RootDocument` with Chat's `"auto"`) or stay
   light-only for this redesign?
2. Product owner: is the Overview home in scope for phase 1 (built from existing endpoints) or should `/` continue
   to redirect to `/agents`?
3. Product owner: should the header user menu replace the visible name/role/logout row, or keep them visible?
4. Product owner: which list volumes require server-side paging/filtering vs client-side (agents, toolboxes,
   registry, catalog, reviews, users)?
5. Design owner: confirmed by owner — list and overview pages use the full content width; editor/form pages limit
   their content width (readable form size). Confirm density against the shared `@xone/ui` Ant-derived theme.
6. Product owner: is the command palette (phase 7) wanted now, or defer until after phase 6 feedback?
