# Design: Xone Studio console rebuild (design-first with FE DevKit)

Status: proposed (2026-12-18, checked against `5ad2308` and FE DevKit `0.8.0`). This is the source of truth for the
Studio console rebuild epic and its phase child issues. It supersedes the remaining phases of
[studio-ui-redesign.md](studio-ui-redesign.md) after commit `5ad2308` stripped Studio to a foundation shell;
[studio-forms-ux.md](studio-forms-ux.md) remains the detailed field/interaction reference. No server contract change is
required.

## Decision needed

Approve rebuilding the Xone Studio console on the existing foundation shell in small verified vertical slices, following
FE DevKit (`@fe-kit` -> `@fe-next`, profile `next-app`) and the Studio binding in
`apps/studio/.cursor/skills/project-binding.md`, with no agent-runtime, storage, permission, or API changes.

## Current state (evidence)

- `5ad2308` ("strip Studio to a shell") removed every Studio feature screen, module, route, message namespace, and
  logic test. `apps/studio` now has only:
  - auth (`modules/auth/*`, `app/login/page.tsx`, `AuthGate`, `AdminOnly`, 401 -> `/login`),
  - one shell (`modules/shell.tsx`) with a single Home nav item (`modules/shell-nav.ts`),
  - the typed API client (`modules/lib/client.ts`), request hooks (`modules/lib/use-request.ts`), issue/URL helpers
    (`modules/lib/issues.ts`, `modules/lib/list-search.ts`),
  - shared components (`modules/components/{load-state,list-page,empty-state,delete-button,form-section,sticky-actions,unsaved-guard}.tsx`),
  - i18n (`messages/{en,vi}.json`, `messages/messages.test.ts`), `proxy.ts` host/origin refusal, and Next/security
    configuration.
- The previous implementation is at `dc8c626` in git history and is referenced by older proposals (their file paths no
  longer exist). Prior Beads issues (`agent-playground-10k.*`, `agent-playground-36y.*`) are all closed. Treat old code
  as prior art only after checking it against the current `@xone/contracts` schemas: for example, providers are now
  multi-model (`Provider.Info.models: string[]`), and the old toolbox form kept only `sources[0]`, which would drop
  additional sources.
- The server already exposes every endpoint these screens need. `packages/contracts/src/api.ts` is the route table,
  `packages/contracts/src/client.ts` is the typed client, and `apps/server/src/auth/policy.ts` is the route policy
  (`public` / `authenticated` / `admin`; resource ownership and review rules live in `@xone/builder`).
- Useful current contracts:
  - `ErrorBody.Info` carries `{ error: { code, message, fields?, current? } }`; conflicts answer `409` with field paths
    and the latest server state in the shape of the route's response.
  - Toolbox writes accept compare-and-set fields (`expectedDraftVersion`, `expectedPublishedVersion`) and return typed
    conflicts with `fields` + `current: Toolbox.Detail` (`Toolbox.Conflict` / `PublishInput` / `RollbackInput` /
    `ToolboxReview.SubmitInput` / `DecideInput`).
  - Secrets and provider API keys are write-only: list/read responses never contain values. Skill files upload through
    the dedicated raw-body route with `X-File-Name`.
  - `GET /api/catalog/tools` accepts `q` and `category`; `GET /api/registry` accepts `kind` and `category`;
    `GET /api/toolbox-reviews` accepts `state`.
- FE DevKit is installed locally for Cursor at `~/.cursor/plugins/local/fe-devkit` as **0.8.0** (22 skills). The Studio
  binding is `apps/studio/.cursor/skills/project-binding.md`; the scoped Cursor rule is
  `.cursor/rules/fe-devkit-studio.mdc`. Reload the Cursor window to pick up the updated plugin in the UI.

## Scope

In scope (`apps/studio` only, plus shared `@xone/ui` only if a shared behavior needs a tested fix):

- One console shell with grouped, role-aware navigation and an Overview home (FE DevKit `@fe-ui` P4 workbench).
- Feature screens for Agents, Toolboxes, Registry, Catalog, Providers, Ceiling, Reviews, Users, Secrets, and Audit
  (P1 lists, P3/P5 forms, P7 exceptions).
- Shared Studio primitives and conventions, a small keyed read cache with explicit invalidation, URL-backed list state,
  conflict handling, route loading/error states, dirty guards, and en/vi copy parity.
- Component/unit tests with jsdom + Testing Library for shared primitives and pure logic; manual real-server checks for
  flows.
- Update Studio README/AGENTS/binding product notes as screens land.

## Non-goals

- No change to agent runtime, runs, sessions, permissions, review/ownership rules, secrets encryption, or storage.
- No new API route or contract change unless a list needs server-side paging/filtering that existing endpoints cannot
  provide. If needed, it starts in `packages/contracts/src/api.ts`, is classified in `apps/server/src/auth/policy.ts`,
  adds a thin handler + tests, and updates `apps/chat/lib/api-access.ts` only if Chat calls it.
- No Xone Chat redesign; no Studio graph/chat "shape and prove" workspace (FE DevKit `@fe-ui` P8). That needs server
  support (graph spec, live run inside the agent route) and is future work.
- No Platform Settings screen for `GET/PUT /api/settings` in this rebuild. Behavior settings remain administered through
  the API as documented in the root README; add a screen later only if the owner asks.
- No password-change UI (`POST /api/auth/password` exists; current Studio only signs in/out and shows account info).
- No command palette / quick switch in the initial slices; tracked as a separate stretch issue.
- No new UI library, runtime dependency, state library (Redux/Zustand), query library, form library, URL library, or E2E
  framework. Only test devDependencies mirroring `@xone/ui` are added (see Testing).

## FE DevKit usage

Authority order per the kit: repo `AGENTS.md` -> `apps/studio/.cursor/skills/project-binding.md` -> kit skill docs. The
binding overrides generic kit defaults where they differ; these deviations are intentional and documented here:

| Topic | Kit default for `next-app` | Studio decision (binding wins) |
| --- | --- | --- |
| Feature folders | `modules/<feature>/components` + `lib/` | Flat `modules/<feature>/` UI, `modules/<feature>/lib.ts` or `*-form.ts`; shared chrome in `modules/components/`; feature-agnostic code in `modules/lib/` |
| Server state | TanStack Query | Custom keyed resource cache in `modules/lib/use-request.ts` (no TanStack Query) |
| Forms | `@mantine/form` when Mantine | Controlled React state; validation in pure `modules/<feature>/*-form.ts` / `lib.ts` via contracts schemas |
| URL state | `nuqs` when installed | `useSearchParams` / `useRouter().replace` from `next/navigation`; parsers in feature libs |
| Routing | cookie locale, no `[locale]` | Same (next-intl cookie `DX_LOCALE`; default `vi`; shipped `vi`, `en`) |
| UI | Mantine defaults; CSS modules only when needed | Same; read the `mantine` MCP docs for installed 9.8.x before component code; keep `@xone/ui` theme/chrome |
| Tests | Vitest + Playwright | Vitest; jsdom + Testing Library component tests are added by this plan (mirroring `@xone/ui`); no Playwright |
| Writes | feature `actions.ts` | Browser `client.*` through the single `modules/lib/client.ts` (Next `/api` rewrite); no actions.ts for now |

Skill routing for this work:

| Skill | Used for |
| --- | --- |
| `@fe-kit` | Hub; resolve binding; verify matrix |
| `@fe-next` | Thin `app/` routes, `modules/<feature>/` placement, server shell, no second store, i18n keys |
| `@fe-ui` | P1 list/queue, P3 form, P4 workbench Overview, P5 settings-like forms, P7 exceptions; T0/T1/T2 spacing; Clean UI copy; permissions UX |
| `@fe-forms` | Create/edit flows, field errors, error summary, dirty state; UX from `fe-ui` forms-validation-ux |
| `@fe-url-state` | List filters/sort/tabs in URL; validate query params; `replace` while typing/filtering |
| `@fe-mantine` / `@fe-components` | Version-matched Mantine 9.8.x API lookup; existing theme and color scheme; no second provider |
| `@fe-testing` | Test levels, RTL role queries, form/pending tests; jsdom setup; no server mocks |
| `@fe-security` | Session cookie, 401 redirect allowlist, role UI as UX only, uploads, write-only secrets, CSP/proxy invariants |
| `@fe-errors` | Route error boundaries, API error mapping, retry; correlation-free simple messages |
| `@fe-data-sync` | Pessimistic writes, 409/compare-and-set conflict UX, explicit invalidation; no optimistic mutations; Studio has no run stream |
| `@fe-api-contract` | Use the existing Zod contracts + typed `Client`; no OpenAPI codegen; list query params from contracts |
| `@fe-i18n` | All copy in en + vi; ICU interpolation/plurals; `messages.test.ts` parity |
| `@fe-naming` | Kebab-case files, PascalCase component exports, namespace product-area message keys |
| `@fe-session` | Keep AuthGate 401 behavior; clear cache/memory on logout |
| `@fe-tokens` / `@fe-upgrades` / `@fe-performance` / `@fe-observability` / `@fe-flags` | Not active changes: reuse `@xone/ui` tokens; only test devDeps added with versions matching `@xone/ui`; measure only obvious fetch bursts; no telemetry/flags requested |

## Information architecture and routes

Navigation groups (role filtering is UX only; the server enforces):

| Group | Item | Routes | Roles | Pattern | Server calls (primary) |
| --- | --- | --- | --- | --- | --- |
| Overview | Overview | `/` | both | P4 workbench | `agent.specs`, `toolbox.list`, `catalog.tools`, admin `review.queue({ state: "pending" })` |
| Build | Agents | `/agents`, `/agents/new`, `/agents/[id]` | both view; admin write | P1 -> P3 | `agent.specs`, `agent.get`, `agent.create/update/remove`; options from `registry.list`, `toolbox.list`, `provider.list`, `agent.specs` |
| Build | Toolboxes | `/toolboxes`, `/toolboxes/new`, `/toolboxes/[id]` | both; owner/admin manage, admin publish/rollback/approve, contributor submit own | P1 -> P3/P2c tabs | `toolbox.*`, `toolbox.reviews`, `registry.list`, `secret.list` (names only in UI), `openapi` via `toolbox.import` |
| Build | Registry | `/registry`, `/registry/new`, `/registry/[id]` | both view; admin write | P1 -> P3 | `registry.list/get/create/update/remove`, `usage`, `test`, `reviews`, `acceptReview`, skill file routes; `categories` |
| Build | Catalog | `/catalog` | both | P1 + detail panel | `catalog.tools({ q, category })`, `catalog.categories` |
| Govern | Ceiling | `/ceiling` | both view; admin write | P5 | `settings.ceiling`, `settings.setCeiling`, `registry.list({ kind: "policy" })` |
| Govern | Providers | `/providers` | admin | P1 -> P3/P5 | `provider.list/get/create/update/remove` |
| Govern | Reviews | `/reviews` | admin | P1 work queue | `review.queue`, `toolbox.list`, `toolbox.approve`, `toolbox.reject` |
| Govern | Users | `/users` | admin | P1 + P3 modal/inline | `user.list/create/update/resetPassword` |
| Govern | Audit | `/audit` | admin | P5/P1 | `audit.toolboxCalls(query)` |
| Account | Secrets | `/secrets` | own (both) | P1/P3 | `secret.list`, `secret.put`, `secret.remove` |

`/login` stays the existing centered sign-in card. Shell skips the locale URL segment (cookie routing). `AdminOnly`
remains the guard for admin-only pages; nav omits admin items for contributors instead of showing disabled teases.

### Overview (`/`, P4 workbench)

- Role-aware modules built only from existing endpoints:
  - Broken agents: `agent.specs` entries with `errors.length > 0` (fix link -> `/agents/[id]`).
  - Unpublished toolbox drafts: `toolbox.list` entries with `publishedVersion === null` (link -> `/toolboxes/[id]`);
    toolboxes with `reviewState === "pending"`.
  - Pending reviews: admins fetch `review.queue({ state: "pending" })`; contributors show only their own pending
    `reviewState === "pending"` toolboxes. Admin-only requests/data are absent for contributors.
  - MCP definitions needing review: from `catalog.tools`, tools whose `source.type === "mcp"` and `review.state !==
    "approved"` (link -> Catalog or the MCP registry item where available).
  - Counts/shortcuts into Agents, Toolboxes, Registry, Catalog; quick actions `New agent` (admin only) and
    `New toolbox` (both).
- 5-9 modules maximum; one module failing shows its own error/retry without blanking the page; each module has loading
  skeleton and empty state. No duplicate full lists; each attention module links to its filtered destination.

## Data and state architecture

- **One API boundary:** `modules/lib/client.ts` (`@xone/contracts/client`) remains the only fetch wrapper. It sends the
  session cookie through Next's `/api` rewrite and notifies 401 listeners (`AuthGate` redirects to `/login?next=...`).
  Never create a second HTTP client or call the server origin from the browser.
- **Small keyed read cache:** extend `modules/lib/use-request.ts` with a dependency-free, typed resource hook (for
  example `useResource(key, load)` with a module-level cache):
  - deduplicates concurrent requests with the same stable key,
  - keeps last data visible while refreshing, exposes loading/error/reload,
  - `invalidate(prefix)` marks matching keys stale and refreshes mounted subscribers; mutations invalidate the affected
    keys after success,
  - wraps async results into release values (no new store library),
  - `clearClientCache()` runs on logout/401 workspace exit so no user data survives sign-out,
  - tests use scripted promise functions, not mocks of React hooks.
  `useAction` remains the mutation helper (`pending`, `error`, `runDetailed`); forms keep their own draft state.
- **URL state:** list filters/sort/page/tab live in the URL via `useSearchParams` + `router.replace` (no history spam
  while typing; debounce text input if needed). Existing helpers in `modules/lib/list-search.ts` stay the basis. Each
  feature has one parser/validator for its URL keys (Zod or explicit guards), strips unknown keys, applies safe
  defaults, and uses the same parsed values for UI and API query. Examples: Catalog `q`, `category`; Registry `kind`,
  `category`, `q`; Reviews `state`; Toolboxes `q`, `status`; Users `q`. No request loops: parsed params produce stable
  strings/keys.
- **Editor session/drafts:** controlled React state in the feature screen; canonical draft created from server detail;
  validation on submit/blur via contracts schemas in pure `*-form.ts`/`lib.ts` helpers; no form library. Unsaved draft
  is not copied into the cache; saving through `client.*` updates cache/invalidations.
- **Conflicts:** send compare-and-set fields where the contract supports them (`expectedDraftVersion`,
  `expectedPublishedVersion` for toolbox update/publish/rollback/submit/decide). Map `Client.Error` once:
  status + `message` + `fields` -> form `Issues`; a 409 with `current` surfaces a clear conflict notice and a Reload
  action that replaces the editor baseline with current server state after user confirmation (never silently overwrite
  edits). Writes are pessimistic (no optimistic mutation UI) per `@fe-data-sync`.
- **Loading/error routes:** add segment `loading.tsx` skeletons and `error.tsx` using the shared `RouteError` pattern
  where a route owns async content; in-page loads use skeletons/alerts with retry. Page-level not-found maps 404 from
  `agent.get` / `toolbox.get` / `registry.get` to `notFound()` or a P7-style exception with a return link.
- **Secrets:** secret values and provider API keys stay in local component state only for the duration of the form;
  clear on save/cancel/unmount, never cache, log, or render; tables show metadata (`name`, `updatedAt`) only.

## Shared UI, forms, and visual conventions

- Use installed Mantine 9.8.x and the shared `@xone/ui` theme (`RootDocument`, `BaseProviders`, `PageHeader`,
  `AppHeader`, `RouteError`, `SettingsDialog`). Before writing component code, look up exact props in the `mantine`
  MCP tools (docs match 9.9.x; confirm against installed types for 9.8.x). CSS modules only when Mantine cannot express
  the layout. Named icon imports from `@tabler/icons-react`; one distinct icon per nav item (Catalog vs Registry must
  differ).
- Appearance: keep the shared `@xone/ui` behavior (`RootDocument`/`BaseProviders` default light, SettingsDialog offers
  light/dark/auto). Verify badge/alert/table contrast in both light and dark; do not add a second provider or theme.
- Page widths: all list/overview/catalog pages use the full content area; editor/form pages cap readable width via
  `PageContainer` variants: agent/registry editor ~880px, toolbox editor ~1040px, small forms (users/secrets) <=760px,
  ceiling ~640px. Inside editors use Mantine `Grid`/`SimpleGrid` so short fields pair and textareas/collections use
  the main column; never stretch inputs across the window.
- Target primitives in `modules/components/` (plain props only; build on existing files, keep presentational):
  - `PageContainer` (wide/full vs capped editor variants).
  - `EditorPage` / `EditorGrid` (main + aside slots) and `FormSection` (exists; add optional anchor id).
  - `SectionNav` / `SectionTabs` (large editors; deep link via `?tab=` or `#section`; persists on reload).
  - `StickyActionBar` (evolve existing `StickyActions`; wraps on small screens; respects safe-area bottom) with
    `SaveStatus` (`Unsaved changes` / `Saving…` / `Saved` / server error; `role="status"` / `role="alert"`).
  - `FieldIssueSummary` (top-of-form list of `Issues` with human field labels and anchors; focusable; first invalid
    field focused on submit), `JsonField` (validated monospace JSON textarea, format action, inline error; only behind
    explicit "Advanced JSON"), `PairsEditor` (key/value rows), `SchemaParamsEditor` (structured flat JSON-Schema
    object rows: name/type/required/description; switches to `JsonField` preserving original schema when unsupported),
    `CollectionEditor`/`CollectionCard` (header summary, add at section header, labelled remove, collapse, empty
    state), `OrderedList` (explicit up/down reorder with item-named labels for order-sensitive rules/prompts/policies).
  - `StatusBadge` centralizing readiness (ready/broken), toolbox review state (pending/approved/rejected/superseded),
    MCP definition state (approved/changed/pending), risk (read/write/destructive), permission action
    (allow/ask/deny), and projection state (published/unpublished/matches/different). Text label + color, never color
    alone.
  - `DataTable` (column config, caption/`aria-label`, `scope="col"`, labelled horizontal scroll container, skeleton,
    empty, error/retry, optional pagination) and `ListToolbar` (debounced search, filters/sort chips or selects, active
    filter count, clear filters).
  - `ConfirmModal` generalizing `DeleteButton` (accessible title, pending state, close blocking while pending);
    retain `DeleteButton` API or migrate callers cleanly.
  - `useDirtyGuard(snapshot)` evolving `UnsavedGuard`: compares canonical draft to saved snapshot, warns on
    `beforeunload`, and confirms before Studio-owned navigation (sidebar link/back/cancel) and destructive actions;
    verify the installed Next 16 docs for supported navigation blocking before relying on a framework API, and never
    lose edits silently.
  - Keep `LoadState`, `EmptyState` (three tones: global create CTA, filtered clear action, not-found), `ListPage`; adapt
    them to the new primitives instead of duplicating.
- Form UX behavior: essentials first, advanced fields behind disclosure or labelled tabs; inline error at field with
  `aria-describedby` wiring; server field errors mapped identically; summary at top focused on failed submit; primary
  action disabled while pending; success shows `Saved`/status and updates baseline; no double submit. Details per
  screen follow `studio-forms-ux.md` (agent/toolbox/registry/small forms).

## Screen designs

### Agents (`/agents`, `/agents/new`, `/agents/[id]`)

- List P1: `agent.specs()` (includes broken agents with `errors`); columns name/description, mode, model, tools count,
  category, readiness (`StatusBadge`: broken when errors non-empty). Search by name/description, status filter
  (all/ready/broken), category filter, sort in URL; empty vs filtered-empty states; row opens `/agents/[id]`.
  Contributors (read-only, since `agent.create/update/remove` are admin-only) do not see Create/Edit/Delete actions;
  admin gets `New agent` primary action.
- Editor P3 (create admin-only; detail view read-only for contributors): `agent.get(id)` returns `{ spec, errors,
  effective? }`. Tabs/sections:
  - Basics: Name (slug hint), Description, Category, Mode (primary/subagent/all with short plain descriptions).
  - Prompt: Prompt blocks as ordered list (registry prompts; reorder/remove; hint "placed before the agent prompt in
    this order"), Agent prompt textarea.
  - Tools: "Add tool" grouped searchable picker (MCP servers from registry; published toolbox versions with
    `publishedOperations`); each tool is a collapsible card showing type badge `MCP`/`Toolbox`, name, coverage summary
    (`All tools` or selected count), remove labelled with name; expanded: toolbox pinned version + `Use latest vN`,
    tools MultiSelect/TagsInput ("Only these tools" or all), `discover` switch with hint; empty state.
  - References: Skills (registry skill items), Subagents (`agent.specs`, exclude self), Policies (ordered list because
    merge order matters) with short role descriptions.
  - Permissions & limits: own rules ordered editor (Tool, Pattern, Action allow/ask/deny, remove, reorder) with
    last-match-wins + ceiling hint; Step limit and Token budget numeric fields with `Server default` placeholder and
    effective value in aside.
  - Model: Provider select (`provider.list`; unset = platform default) and Model select from `provider.models` (first
    model is default when unset); show when provider selected.
  - Aside Effective configuration (saved state only): model, limits with source (agent/server), resolved tools, prompt
    component order, policy sources/ceiling, "saved agent only" note; compile `errors` shown as alert.
- Sticky action bar: Save (admin), SaveStatus, dirty guard; Delete in header (admin) with ConfirmModal; create redirects
  to saved agent detail; conflict/409 shows reload action.
- Pure logic in `modules/agents/agent-form.ts` (+ `rules` helper shared with policy rules editor): `toDraft`/`toInput`
  against `AgentSpec.Input`, tool refs, limits (empty string = unset), ruleset [[Tool, Pattern, Action]] order
  preserved. Tests cover round-trip, errors, limits, ordered rules, tool refs/discover.

### Toolboxes (`/toolboxes`, `/toolboxes/new`, `/toolboxes/[id]`)

- List P1: `toolbox.list()`; search, owner, published/unpublished, review state, enabled filters in URL; columns
  name/prefix, description, category, published version, review state badge, enabled, owner, updatedAt; create allowed
  for both roles (contributors create own drafts); row opens editor.
- Editor P3/P2c with `?tab=` deep links: **General · Source & credentials · Operations · Test · Versions & review**.
  Header meta: published version / "Not published", draft hash vs published hash state (`draftHash === publishedHash`
  matches/different), review state, enabled; conflict alert at top with Reload. Tab labels show issue-count badges when
  validation finds errors. Owner hint when contributor lacks manage rights; actions disabled with reasons per
  `permissions-ux`.
  - General: Name, Prefix (read-only after creation; immutable reason), Description, Category, Enabled switch.
  - Source & credentials: manage `spec.sources` as a collection so multi-source toolboxes round-trip without data loss
    (fix the old single-source assumption): add API or Native source, remove labelled source, per-source name/id.
    API source: baseUrl, allowHosts tags (author restriction hint), Limits & retries in a collapsible group (timeout,
    request/response bytes, redirects, retries, rate limit); credentials as `CollectionEditor` cards (header summary
    `SECRET_NAME -> Header` at host; fields Secret name (reference from `secret.list` names/entry), Header, Value
    prefix, Approved host, Scheme; empty state explains secret references; never values). Native source: core tools
    checklist/MultiSelect from `Toolbox.NATIVE_TOOLS` with descriptions and allowHosts hint.
  - Operations (per selected API source): desktop master-detail with sticky left list (method badge, name, risk badge,
    validation error dot) + `Add operation`; mobile switches to in-place/full-width editor. `Import OpenAPI` opens a
    modal/drawer wizard (paste JSON -> Inspect -> compatible operations with warnings -> Add selected) using
    `toolbox.import` preview/apply; never publishes. Operation sections: Basics (Name, Description, Method + Path with
    `/items/{id}` placeholder and path-param hint, Category); Risk & permission (risk SegmentedControl
    read/write/destructive with one-line effect description; derived permission default `ask` for write/destructive;
    destructive "never remembered" note); Parameters via `SchemaParamsEditor` with Advanced JSON `JsonField` ("the
    model supplies only these arguments"); Fixed query via `PairsEditor` with JSON fallback; Response (top-level
    select tags + max response bytes placeholder default, hint about text body).
  - Test: operation select (risk badge), arguments via structured params when simple else `JsonField`, Test button;
    write/destructive tests show the redacted request preview card and require Confirm/Cancel using the
    `confirmationRequired`/`confirmationToken`/`confirm` flow unchanged; result card (passed/failed, method + URL,
    output/error); show `lastTest` summary for the saved draft.
  - Versions & review: published status/hash card, version list (`toolbox.versions`), version detail panel/modal
    (`toolbox.version` with spec, tools snapshots, tests, references; changes from previous version via pure diff
    helper), rollback with impact (referencing agents from `references`) in ConfirmModal; review card showing state
    badge, submitter/reviewer, notes, history (`toolbox.reviews`), contributor Submit for review (own, no pending
    review) with note + expected versions, admin Approve/Reject pending decision with note + expected versions, admin
    own/legacy direct Publish with optional note; after publish/rollback/submit/decision invalidate detail/versions/
    reviews/list and update hashes/baseline from response.
  - Sticky bar: `Save draft` primary when dirty or needed; `Validate` secondary (`toolbox.validate` shows errors/tools
    result); role-aware Publish/Submit shortcut optional paired with Review panel. Conflict handling uses
    `expectedDraftVersion`/`expectedPublishedVersion`; on 409 show Reload with latest current detail.
- Pure logic in `modules/toolboxes/toolbox-form.ts` (draft <-> input for all source/operation/credential/limits fields,
  multi-source preservation, `importedOperation`, expected-version helpers, test fingerprint, permission default,
  conflict extraction), `toolbox-diff.ts` (version diff/references impact), and `modules/lib/roles.ts` +
  `modules/toolboxes/review.ts` (role/ownership/canSubmit/canApprove helpers and note/expected inputs). Preserve tests
  for these pure modules.

### Registry (`/registry`, `/registry/new`, `/registry/[id]`)

- List P1: kind tabs with counts from `registry.categories()` and `registry.list({ kind, category })`; search/category
  in URL (`kind`, `category`, `q`); item usage hint; admin `New item` action; contributors read-only.
- Item editor P3: `registry.get(id)`, `registry.usage(id)`; usage alert/list (agents using it, ceiling true) and delete
  disabled with reason when used or ceiling. Basics: Name, Description (skill description tells model when to use it),
  Category. Kind fields:
  - Policy: `RulesEditor` (`modules/rules/rules.ts` or feature lib) ordered rules + `noRemember` tags; last-match-wins
    hint.
  - Skill: Instructions textarea; Files collection via `client.registry.upload/download/fileText/removeFile`: file picker
    with accepted extensions unchanged (max `Registry.MAX_FILE_BYTES`), list size/name, view extracted text, download
    original, labelled remove, helper about text extraction.
  - Prompt: Body textarea.
  - MCP server: Prefix (read-only after creation), URL, Headers `PairsEditor`/JSON textarea with `${env:NAME}` hint
    tied to `registry.allowEnv`; `Test connection` button -> `registry.test` lists tools below; Tool definition reviews
    from `registry.reviews` with approved/changed/pending badges, baseline/current definition preview + hashes,
    Accept current definition via ConfirmModal + optional note (`registry.acceptReview`, admin). Stdio legacy items show
    why they cannot run rather than exposing editing of unsupported transport.
- Create/update/remove/test/accept/file mutations are admin-only per policy; hide/disable accordingly (UX only).
- Pure logic in `modules/registry/item-form.ts` validating `Registry.Input`, kind defaults, header pairs/env refs,
  file/text helpers.

### Catalog (`/catalog`)

- P1 search/list using server query params `q` and `category` from URL (parsed/validated); counts from
  `catalog.categories()`. Columns: name, description, source (toolbox version/source or MCP server/prefix item), risk
  badge, category, review state badge, permission default badge + matching patterns summary. Detail panel/drawer
  selected by row (accessible button; deep-link optional via `?tool=`): full description, strict flag, parameters
  JSON viewer (readable preformatted/monospace), source provenance, version, definition pin/hashes, review state
  (baseline/current/reviewedAt), matching permission patterns. No edits; links to source toolbox/registry item where
  route exists. Loading/empty/error states; mobile table scroll container.

### Providers (`/providers`, admin)

- List + create/edit form in bounded card (~760px) and table below (or route-level form if larger). Fields: Name,
  Models (collection/tag editor; at least one, unique, max 100; first is default), Base URL optional (http/https host,
  no credentials/query/fragment), API Key (password input; required on create; on edit placeholder "Leave blank to keep
  stored key"; never prefilled/returned). Validate with `Provider.CreateInput`/`UpdateInput` in
  `modules/providers/lib.ts`; update omits empty apiKey. Delete with ConfirmModal; refusal while an agent selects the
  provider shows mapped server error. List never displays keys. Pure tests for create/update payloads (existing
  `lib.test.ts` shape restored).

### Ceiling (`/ceiling`)

- P5 bounded card (~640px): policy Select from `registry.list({ kind: "policy" })` plus a "Platform settings default"
  option mapping to `{ policyID: null }`; current selection from `settings.ceiling()`. Both roles view; only admin
  Save (`settings.setCeiling`); success status; error alert; hint that changing recompiles every agent (runs already
  going keep rules). Clearable to default. Disable Save when unchanged/invalid.

### Reviews (`/reviews`, admin)

- P1 work queue: `review.queue({ state })` with state filter in URL (default `pending`; states pending/approved/
  rejected/superseded/all). Join with `toolbox.list()` summaries to show toolbox name/prefix/owner. Each row: toolbox,
  draft version/hash, submitter, submittedAt, state badge, note; actions: open toolbox editor, Approve/Reject pending
  with note + confirmation, sending `DecideInput` with `expectedDraftVersion = review.version` (and no
  expectedPublishedVersion, mirroring queue semantics) via `toolbox.approve/reject(toolboxID, reviewID, input)`;
  invalidate queue + toolboxes; map 409 conflict to reload queue/row. Empty state "No pending reviews" distinct from
  filtered empty.

### Users (`/users`, admin)

- P1 + compact create form card (~760px): Email, Name, Role (admin/contributor), Password (hint 12+ chars); validate
  `Auth.CreateUserInput` in `modules/users/lib.ts`. Table of users with edit in place/expandable form for name, role,
  disabled (validate `Auth.UpdateUserInput`), Save enabled when changed; Reset password ConfirmModal (420px) with
  password input + `Auth.ResetPasswordInput`; disable action explained as revoking sessions; success/error feedback;
  no password hashes/values rendered. Prevent self-lockout errors surface from server.

### Secrets (`/secrets`)

- P1/P3 bounded field grid (~760px, not stretched): write-only upsert form Name + Value with `Secret.Name` and
  `Secret.PutInput` validation in `modules/secrets/lib.ts`; helper beside value says values are stored encrypted and
  never shown again. Table of metadata from `secret.list()`: name, updatedAt, delete ConfirmModal; deleting removes via
  `secret.remove(name)`; after save clear Value and reload metadata; updated secret replaces summary. Never cache or
  render values; secret name UI can offer existing names for credential pickers in Toolboxes.

### Audit (`/audit`, admin)

- Filters form matching `Audit.Query` (`from`, `to`, `toolboxID`, `runID`, `limit` 1-10000) in URL; Generate button
  calls `audit.toolboxCalls(query)`; show result summary (generatedAt, item count, truncated warning) and table
  (tool/toolbox/version/definition hash/targets/approval/outcome/time/duration) or empty state; download JSON
  attachment using existing filename helper (`exportFilename(generatedAt)`) and object URL cleanup. Filter validation
  in `modules/audit/lib.ts`; error alert; redacted data only (schema never carries arguments/output/task text).

### Auth, shell, and account (existing foundation)

- Keep `/login`, `AuthGate`, `AdminOnly`, `modules/auth/lib.ts` (`safeNext`, `loginPath`, `isAuthEndpoint`), 401
  redirect, `logout`, `SettingsDialog`, `proxy.ts` Host/Origin refusal, and headers. Shell update is limited to grouped
  nav, role-aware links, icons, account popover content/labels, and focus/announcement improvements.

## Security and role invariants (must not regress)

- Roles are enforced server-side in `apps/server/src/auth/policy.ts` and `@xone/builder`; UI hiding/disabling is UX
  only. Use `modules/lib/roles.ts` (pure helpers: `isAdmin`, `ownsToolbox`, `canManageToolbox`, `canDirectPublish`,
  `canRollback`, `canSubmit`, `canApprove`) and `AdminOnly`; never import another feature's internals.
- Mutating routes that are admin-only by policy: agent create/update/remove, provider create/update/remove, registry
  create/update/remove/test/accept/upload/removeFile, toolbox publish/rollback/approve/reject, review queue, user
  routes, audit export, settings update/setCeiling. Show read-only UI for contributors where view routes exist.
- Secrets: `/secrets` and provider API key are write-only; toolbox credentials reference secret names only; never
  render, cache, log, or include values in messages/URLs; clear value state after save/cancel.
- Keep `modules/lib/client.ts` as the single fetch door and `/api` rewrite; keep `proxy.ts` refusal, `next.config.ts`
  headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `frame-ancestors`, `Permissions-Policy`), and
  `@xone/contracts/hosts`.
- `apps/studio` imports only `@xone/contracts`, `@xone/ui`, framework dependencies, and new test devDeps. No new
  runtime package.

## Testing and verification

- Commands (from `apps/studio` unless noted; binding commands): `bun run dev` (or root `bun run dev:studio`),
  `bun run test` (unit/component), `bun run typecheck`, `bun run lint`, `bun run stylelint`,
  `bun run format:check`, `bun run check` (all Studio checks). From repo root before finishing: `bun run check` and
  `bun run test`. Note: `bun test` must never run from repo root; jsdom needs `node` on PATH
  (see `packages/ui/AGENTS.md`).
- Test harness (first issue): mirror `packages/ui/vitest.config.ts` and `src/testing/setup.ts` — add
  `@vitejs/plugin-react`, `jsdom` (29.1.1), `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`
  to `apps/studio` devDependencies (no runtime deps), set jsdom environment + setup file, add a small Studio
  `test/render.tsx` wrapper that provides `NextIntlClientProvider` with merged `@xone/ui` + Studio messages and
  `BaseProviders` (and supports locale en/vi). Update binding test wrapper row when added.
- Levels: pure logic tests for form converters, URL parsers, role helpers, conflict mapping, cache dedupe/invalidate,
  overview summaries, diff/impact, audit filename/query validation, message parity; component tests with jsdom/RTL for
  primitives and shell/orchestration (role queries, dialog focus/escape/title, table caption/scope, error summary
  anchors, dirty guard beforeunload, JsonField/SchemaParamsEditor round-trip, CollectionEditor/OrderedList controls,
  StatusBadge text+color); manual real-server checks per slice (admin + contributor sessions, create/edit/delete,
  conflicts, publish/rollback/review, secrets write-only, files, MCP test/review, users, ceiling, audit) recorded in
  issue notes. Avoid mocks of the server; do not copy implementation logic into tests. No Playwright per binding.
- i18n: every new label/hint/error in `messages/en.json` and `messages/vi.json` under product-area namespaces; keep
  `messages.test.ts` green; metadata titles intact; review Vietnamese wording.
- Accessibility/responsive final pass: route change moves focus/announces page title; keyboard/focus audit for nav,
  drawer, settings modal, tabs, confirm dialogs, error summary; table captions/scopes/labelled scroll; status text not
  color-only; contrast checked in light and dark; responsive at 320/768/1280 (drawer nav below `sm`, toolbar wrap,
  sticky bar not covering content, table scroll container).

## Delivery phases (Beads mapping)

Child issues are linked to this document with `spec_id`. Dependencies are blocking edges; sequential order is the
recommended execution order.

1. **FE DevKit 0.8.0 alignment and Studio test harness** (`agent-playground-xop.1`) — binding update, jsdom + RTL
   setup, test render helper.
2. **Studio data layer, errors/conflicts, and role helpers** (`agent-playground-xop.2`) — keyed read cache +
   invalidation, `Client.Error` mapping, `modules/lib/roles.ts`, URL helper tests. Blocked by 1.
3. **Shared Studio UI primitives and visual conventions** (`agent-playground-xop.3`) — primitives list above with
   component tests and recorded width/density/badge conventions. Blocked by 1.
4. **Shell navigation, grouped IA, and Overview home** (`agent-playground-xop.4`) — grouped role-aware nav + P4
   Overview from existing endpoints. Blocked by 2 and 3.
5. **Agents catalog and sectioned editor** (`agent-playground-xop.5`) — list + P3 editor with effective config,
   tools/prompt/policies/limits, provider/model selection. Blocked by 4.
6. **Toolboxes: list, draft foundation, sources/credentials, validation and role helpers**
   (`agent-playground-xop.6`) — list, General + Source & credentials (multi-source safe), validate, conflict/version
   helpers, role permissions. Blocked by 4.
7. **Toolboxes: operations editor, OpenAPI import and test runner** (`agent-playground-xop.7`) — master-detail
   operations, SchemaParams/Pairs/Json fields, import wizard, confirmation-token test flow. Blocked by 6.
8. **Toolboxes: version history, rollback, publish and review workflow** (`agent-playground-xop.8`) — versions/version
   detail, diff/impact, rollback confirm, review panel/history, submit/approve/reject/publish. Blocked by 7.
9. **Admin review queue** (`agent-playground-xop.9`) — `/reviews` P1 work queue, state filter, approve/reject with
   notes/conflict reload. Blocked by 8.
10. **Registry: items, skill files, MCP test and definition reviews** (`agent-playground-xop.10`) — kind tabs, item
    editor for all four kinds, usage/delete guards, files, MCP test/reviews/accept, rules editor. Blocked by 4.
11. **Catalog tools** (`agent-playground-xop.11`) — P1 search/category via server params, categories counts, badges,
    detail panel with provenance, pins, review and permission patterns. Blocked by 4.
12. **Providers and Ceiling** (`agent-playground-xop.12`) — admin provider CRUD (multi-model, write-only key) and
    policy ceiling form. Blocked by 4.
13. **Users and Secrets** (`agent-playground-xop.13`) — admin user management/reset password and own write-only
    secrets metadata/form. Blocked by 4.
14. **Audit export** (`agent-playground-xop.14`) — admin audit filters, export table/download JSON. Blocked by 4.
15. **Studio accessibility, responsive, i18n and visual QA pass** (`agent-playground-xop.15`) — final audit,
    light/dark contrast, en/vi copy review, README/AGENTS/binding updates, full checks. Blocked by 5-14.
16. **Stretch: command palette and cross-entity links** (`agent-playground-xop.16`) — accessible quick switch over
    agents/toolboxes/registry/catalog and deep links between related records. Blocked by 15; not part of the initial
    acceptance.

## Work-quality constraints

- Respect repository style: no semicolons, 120 columns, module namespace exports (`export * as X from "./x"`),
  kebab-case files, PascalCase components, functional array methods, no `any`, no revalidation after boundary;
  `bun run format` in touched packages. `apps/studio` keeps its template formatting config.
- Keep diffs scoped per issue; update missing message keys in both locales in the same change; add tests beside logic
  (`*.test.ts(x)`).
- Do not commit, push, or create PRs unless the owner asks (repository Git policy / `AGENTS.md`).
