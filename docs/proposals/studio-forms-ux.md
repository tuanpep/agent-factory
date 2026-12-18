# Design: Studio form UX (easy to use, less error-prone)

Status: proposed (2026-12-17). Field/interaction reference for the Studio console rebuild in
[studio-console.md](studio-console.md) (2026-12-18, after commit `5ad2308`); companion to
`docs/proposals/studio-ui-redesign.md` (superseded for the rebuild). The implementation mapping below refers to the
closed earlier phases; use the `studio-console.md` issue map for current work. No server, contract, permission or
review-rule changes.

## Problem

Studio forms grew inside one long `Stack`: every field is visible at once, repeated items are stacked cards, relations
are mostly bare MultiSelects, complex values are raw JSON textareas, there is no dirty state or unsaved-changes guard,
validation appears only after pressing Save, and the primary action sits at the bottom of a long page. With full-width
pages the problem gets worse if inputs simply stretch to the window.

Current evidence:

- `agents/agent-editor.tsx` (339 lines): Basics, prompt, tools, references, rules and limits in one column; save at
  the bottom; no dirty state; effective configuration is printed above the form (saved state only); order-sensitive
  references (prompt blocks, policies) use a MultiSelect without reorder affordance; rules are flat rows.
- `toolboxes/toolbox-editor.tsx` (1,623 lines): General, source, credentials, operations, OpenAPI import, test,
  versions, rollback and review all in one `Stack` of Cards; operations and credentials are repeated cards with many
  inputs; `parameters`/`fixedQuery`/`arguments` are JSON textareas; conflict, published hash, review and import
  occupy the top of the page; 20+ state hooks.
- `registry/item-editor.tsx`: kind fields inline; skill files and MCP test/reviews appended below the save button.
- `users/users-page.tsx`: create card on top, then every user as an editable card with its own Save; reset password
  modal.
- `secrets/secrets-page.tsx`, `ceiling/ceiling-page.tsx`: small single-card forms; fields stretch full width.
- Shared: no field hints tied to `aria-describedby`, no error summary/focus on first invalid field, no `beforeunload`/
  in-app dirty guard, repeated collections have no empty state or collapse summary, "saved" is a tiny status text
  beside Save.

## Principles

1. **Full width means room to work, not wide inputs; forms have a size limit.** List and overview pages span the
   content area, while form/editor pages cap their content width: agent/registry editors ~880px, toolbox editor
   ~1040px, users/secrets forms ≤760px, ceiling ~640px. Inside the editor, fields sit in a readable grid
   (single-column fields up to ~640–720px; short fields paired in two columns) and extra width is used for an aside
   (effective configuration, summary, status) or a master-detail list.
2. **One screen, one job; progressive disclosure.** Essential fields first. Advanced things (raw JSON, limits/retries,
   version details) hide behind a disclosure or a labelled tab/section, with the current value still visible in a
   summary.
3. **Show state, don't hide it.** Where am I (`General`, `Operations`...), what is saved (unsaved/saving/saved/error),
   what is wrong (summary + inline), and where did it come from (saved vs unsaved, published vs draft).
4. **Validate where the mistake is made.** Inline validation on blur, full validation on submit, summary at the top
   with links that focus the field, server field errors mapped identically, first invalid field focused.
5. **Make collections readable.** Repeated items (operations, credentials, tools, rules, files, users) are cards with
   a meaningful header summary and collapse/expand; add actions at the section header; empty state with a next step;
   remove actions labelled with the item name; ordering is explicit when it matters.
6. **Protect work and data.** Dirty guard on unload and in-app navigation, explicit "Discard changes" where useful,
   confirmation for delete/rollback/publish where the impact is irreversible or wide, and no secret values ever shown.
7. **Keep existing logic.** All validation remains in `modules/*/lib` / `*-form.ts` using `@xone/contracts` schemas.
   Role checks remain in `modules/toolboxes/review.ts`. This is a UX/layout layer over the same inputs.
8. **Short help only beside ambiguous decisions.** Labels are plain; placeholders are examples (`https://api.example.com`,
   `/items/{id}`, `get_item`), not labels; hints exist where the decision is non-obvious (secret references, risk
   effect, path template, `${env:NAME}`, `last match wins`, destructive approval behavior).

## Shared editor framework

### Page template (limited-width form area)

```
PageHeader: breadcrumbs · title · meta badges (status/review/published/enabled) · Delete (header action)
[Alert: load/compile/conflict/summary errors — focused on failure]
Grid inside a capped editor container (agent/registry ~880px, toolbox ~1040px; never full-width fields)
  Main (base 12, lg 8): sections/tabs content
  Aside (base 12, lg 4): PageAside — status card, effective info, validation summary, help
Sticky action bar (bottom, always visible): Save status · Discard (optional) · primary Save · secondary actions
```

- The page remains inside the AppShell content area, but the editor container caps its width so inputs never stretch
  across the window. Mantine `Grid` inside that cap gives readable field widths; short fields pair inside a
  `SimpleGrid cols={{ base: 1, sm: 2 }}`; textareas, MultiSelects and collection editors span the main column.
- The aside collapses below the main column on `sm`-down or moves under the header as a collapsible summary. It never
  duplicates page navigation.
- Sticky bar sits inside the editor (not fixed over the sidebar), respects `env(safe-area-inset-bottom)`, and wraps on
  small screens. It shows `Unsaved changes`, `Saving…`, `Saved`, or the server error, plus a role-aware primary
  action.

### Components (Phase 2)

| Component | Purpose |
| --- | --- |
| `EditorPage` / `EditorGrid` | Full-width editor frame with main + aside slots. |
| `EditorSection` / `FormSection` | Titled card section with optional one-line description and anchor id. |
| `SectionNav` / `SectionTabs` | Tabs or side-section list for large editors; deep link via `?tab=` or `#section`; keeps state on reload. |
| `FieldRow` / `FieldGrid` | Field layout helpers (1 or 2 columns; keeps inputs readable inside full width). |
| `StickyActionBar` | Bottom action bar with `SaveStatus`, primary/secondary slots; child of the form. |
| `SaveStatus` | Dirty/saving/saved/error indicator (`role="status"`, error `role="alert"`). |
| `FieldIssueSummary` | Top-of-form list of current issues with field labels and anchors; focusable (`tabIndex={-1}`); first invalid field focused on submit. |
| `JsonField` | Monospace textarea for JSON with label, description, inline validation, "Format" button, optional example placeholder; used only behind "Advanced JSON". |
| `PairsEditor` | Key/value row editor (fixed query, headers, simple maps) with add/remove and labelled inputs. |
| `SchemaParamsEditor` | Structured JSON-Schema object builder: rows of name/type/required/description; switches to `JsonField` when the schema is not a simple flat object, preserving the original schema. |
| `OrderedList` | Explicit up/down reorder for rules, prompt blocks, policies and other order-sensitive lists. |
| `CollectionEditor` / `CollectionCard` | Header + add button + empty state + collapsible item cards with summary, labelled remove and optional reorder. |
| `useDirtyGuard(snapshot)` | Compares current normalized draft against the saved snapshot; sets dirty state; blocks `beforeunload` and asks before in-app navigation when dirty. |
| `StatusBadge` | Existing readiness/review/risk/permission semantics in one place (from the UI redesign). |
| `ConfirmModal` | Accessible confirmation for delete, rollback, accept-definition and publish-impact actions. |

### Behaviour

- **Submit:** primary button, `Ctrl/Cmd+S` (inside editor forms) and form `Enter` in single-line forms. Pending state
  disables the bar; success updates the snapshot and sets `Saved`; server errors show in the bar and summary with
  mapped fields.
- **Dirty guard:** `useDirtyGuard` snapshots the canonical draft after load and fallback save. Unsaved navigation asks
  to keep editing or discard (in-app); `beforeunload` warns for tab close. Discard restores the last saved snapshot.
- **Validation:** pure `toInput`/`toDraft` in `*-form.ts` stays the single source. Client errors and server
  `field` errors map through `Issues` and a path→label lookup so the summary says `Operations → Get order → Path`
  instead of `sources.0.operations.0.path`. Focus moves to the summary alert on failed submit, or the first invalid
  field; inline errors stay under each input with `aria-describedby`.
- **Read-only states:** owner-only toolboxes show the existing owner hint and disabled actions; prefix fields stay
  read-only after creation with a one-line reason; used registry items disable delete with the usage list above.
- **Secrets:** never rendered. Credential fields show secret names/references only; helper text says values live in
  Secrets and are write-only.

## Form designs

### Agent editor (`/agents/new`, `/agents/[id]`)

Sections/tabs: **Basics · Prompt · Tools · References · Permissions & limits**.
Aside: **Effective configuration (saved)** card (model, limits with source, resolved tools, prompt components order,
policy sources and ceiling, "saved agent only" note), plus compile errors when present.

- **Basics:** Name (slug hint `letters, digits, - and _`), Description, Category + Mode (mode options with plain
  descriptions: takes tasks / subagent only / both).
- **Prompt:** Prompt blocks as an ordered list (reorder, remove) with hint "placed before the agent prompt in this
  order"; Agent prompt textarea minRows 6.
- **Tools:** "Add tool" grouped searchable Select (MCP servers, published toolboxes with version) at section top.
  Each tool is a collapsible card: header shows type badge `MCP`/`Toolbox`, name, coverage summary (`All tools` /
  `3 of 5`), remove button labelled `Remove <name>`. Expanded: toolbox version line + "Use latest vN" button, tools
  MultiSelect or TagsInput labelled `Only these tools`/`All tools`, discovery switch with its hint, pin note.
  Empty state: "No tools yet — add an MCP server or published toolbox."
- **References:** Skills, Subagents, Policies as searchable MultiSelects with short role descriptions; policies shown
  as an ordered list because merge order matters.
- **Permissions & limits:** Own rules as an ordered table-like editor (Tool, Pattern, Action as allow/ask/deny select
  or segmented control, remove, reorder) with hint "Last matching pattern wins; every rule is capped by the ceiling";
  Step limit and Token budget numeric fields with placeholder `Server default` and effective value in aside.
- **Page actions:** Delete in header; Save in sticky bar with dirty/saved status; create redirects to the saved agent.

### Toolbox editor (`/toolboxes/new`, `/toolboxes/[id]`)

Header meta: published version / "Not published", draft hash vs published hash state (matches/different), review state,
enabled. Conflict alert stays at top with Reload.

Tabs/sections (`?tab=` deep link): **General · Source & credentials · Operations · Test · Versions & review**. Tab
labels show issue count badges when validation finds problems.

- **General:** Name, Prefix (read-only after creation; hint "immutable; permission rules key on tool names"),
  Description, Category, Enabled switch.
- **Source & credentials:** Source type SegmentedControl (`API operations` / `Native core tools`) with a one-line
  description of each.
  - API: Destination base URL, Allowed hosts (tags; hint "author restriction; internal hosts still need operator
    approval"), Limits & retries in a collapsible group with paired numeric fields (timeout, request/response bytes,
    redirects, retries, rate limit). Credentials as `CollectionEditor`: card header summarises `SECRET_NAME → Header`
    at host; expanded fields are Secret name (reference), Header, Value prefix, Approved host, Scheme; add credential
    button; empty state explains secret references. Never show values.
  - Native: Core tools as checkbox list/MultiSelect with short descriptions; allowHosts hint.
- **Operations:** Desktop master-detail: sticky left list of operations (method badge, name, risk badge, error dot)
  with `+ Add operation`; right side is the selected operation editor. Mobile: list opens the editor in place/full
  width. `Import OpenAPI` opens a modal/drawer wizard (paste JSON → Inspect → select compatible operations with
  warnings → Add selected) instead of a permanent inline card.
  - Operation sections: **Basics** (Name, Description, Method + Path paired; path placeholder `/items/{id}` with
    hint about path parameters; Category), **Risk & permission** (risk SegmentedControl read/write/destructive with
    one-line effect description; derived permission default shown, e.g. `ask`; destructive "never remembered"
    note), **Parameters** (`SchemaParamsEditor` rows for name/type/required/description, with Advanced JSON disclosure
    using `JsonField`; hint "the model supplies only these arguments"), **Fixed query** (`PairsEditor` with JSON
    fallback), **Response** (top-level fields tags + max response bytes placeholder default, hint "unset returns the
    text body").
  - Validation errors for an operation appear inline and as a badge on its list row; summary at the top.
- **Test:** Operation select (risk badge), Arguments (`SchemaParamsEditor`-derived form when parameters are simple,
  otherwise `JsonField`), Test button. Write/destructive tests show the existing redacted request preview card with
  Confirm/Cancel and confirmation token flow unchanged. Result card (passed/failed, method + URL, output or error);
  last test summary for the saved draft.
- **Versions & review:** Published status/hash card with version list (view, rollback with existing impact list and
  confirm); version detail panel/modal (changes from previous, tool snapshots, tests, referenced agents). Review card:
  state badge and history; contributor gets Submit for review (note) when allowed; admin deciding a contributor
  toolbox gets Approve/Reject with note; admin own/legacy gets Publish with optional note; direct-publish/submit
  actions can sit in the sticky bar contextually but decisions stay in the Review panel. All role checks use
  `modules/toolboxes/review.ts`.
- **Sticky bar:** `Save draft` primary when dirty; `Validate` secondary with result status; role-aware Publish/Submit
  shortcut optional, always paired with the review panel.

### Registry item editor (`/registry/new?kind=...`, `/registry/[id]`)

Sections: **Basics · Kind fields** (label by kind, e.g. Rules, Instructions, Text, MCP server) with usage alert/list
when the item is used or is the ceiling.

- Basics: Name, Description (skill description helper tells the model when to use the skill), Category.
- Policy: ordered rules editor + NoRemember tags with hint; last-match-wins hint.
- Skill: Instructions textarea (minRows 8) + **Files** collection: upload (file picker with accepted extensions
  unchanged), list with size, view text, download and labelled remove; helper about text extraction.
- Prompt block: Body textarea (minRows 8).
- MCP server: Prefix (read-only after creation), URL, Headers in `PairsEditor`/monospace textarea with `${env:NAME}`
  hint tied to `registry.allowEnv`; **Test connection** button and result tools below in the same section; **Tool
  definition reviews** below with approved/needs-review badges, baseline and current hashes, definition preview for
  changed tools, and Accept current definition through `ConfirmModal` + optional note.
- Header: title, kind badge; Delete disabled when used with reason.

### Small forms

- **Users:** Create form as a compact card (2-column field grid inside the main column or a ~720px grid area):
  Email, Name, Role, Password (hint 12+ characters), clear primary `Create user`; success status. User list is a
  table/cards with edit in place or inline expandable form; name/role/disabled grouped, Save enabled when changed,
  Reset password in a 420px modal with cancel/confirm. No stretched full-width inputs.
- **Secrets:** Full-width card with two-column field grid (Name, Value) inside a bounded field area; write-only hint
  beside the value field; table below with delete confirmation.
- **Ceiling:** Card with the policy Select (readable width), hint, Save + status; full width page layout, not a
  stretched select.
- **Login:** unchanged centered card.

## Responsive and accessibility

- Breakpoints: `sm` (drawer nav), `lg` (main + aside two-column editor), `xl` (master-detail operations). Below `lg`
  the aside becomes a collapsible card under the header; below `sm` sticky bar wraps and secondary actions collapse
  into a `Menu`.
- Keyboard: logical tab order follows the visible section order; section tabs are arrow-key navigable; add/remove/
  reorder controls are real buttons with labels (`Move rule 2 up`, `Remove credential Authorization`); `Cmd/Ctrl+S`
  saves; `Escape` closes modals/drawers; focus returns to the trigger after closing.
- Screen readers: fields use Mantine labels; hints/errors wired with `aria-describedby`; error summary
  `role="alert"` and focusable; status messages `role="status"`; dialogs have accessible titles; reorder buttons
  announce the item by name.
- Contrast/state: dirty/saved/error text and badges rely on text plus colour (shared `StatusBadge`); respect reduced
  motion.
- i18n: every new label/hint/error summary string in `messages/en.json` and `messages/vi.json`; `messages.test.ts`
  keeps parity; Vietnamese wording reviewed.

## Testing and acceptance

- Pure logic stays in `*-form.ts` / `review.ts`; add pure tests for path→label mapping, structured schema
  <-> JSON conversion, ordering helpers, dirty-snapshot comparison, and per-kind field visibility.
- Component tests (jsdom setup from Phase 2): `FieldIssueSummary` focus/anchors, `JsonField` validation, `JsonField`
  format, `StickyActionBar` states, `useDirtyGuard` beforeunload + in-app confirm, `SchemaParamsEditor` round-trip,
  `CollectionEditor` add/remove/collapse, reorder controls.
- Manual checklist per editor against the real server: create/edit/save; failed validation focuses summary/first
  field; server error shown; conflict reload; every role action (`canDirectPublish`, `canSubmit`, `canApprove`,
  `canManageToolbox`); redacted test preview and confirmation; rollback impact; OpenAPI import; skill files; MCP test
  and accept review; users/secrets/ceiling.
- Acceptance: all forms use the shared frame/components; no form uses a raw JSON textarea without a structured
  alternative or explicit "Advanced JSON" label; unsaved changes never lost silently; first validation error is
  focused and summarized; repeated collections have empty states and labelled controls; no secret value rendered;
  `bun run check` and tests pass; responsive checks at 320/768/1280.

## Implementation mapping

- **Phase 2 (`agent-playground-10k.3`):** build and test the shared primitives listed above (plus `EditorPage`,
  `SaveStatus`, `SectionNav`, `PairsEditor`, `SchemaParamsEditor`, `CollectionEditor`, `OrderedList`).
- **Phase 3 (`agent-playground-10k.4`):** apply compact form grids and table patterns to Users, Secrets and Ceiling
  lists/forms.
- **Phase 4 (`agent-playground-10k.5`):** rebuild Agent, Toolbox and Registry item editors to this design; split
  `toolbox-editor.tsx` into section components (General, Source/credentials, Operations, Test, Versions/Review) and
  keep behaviour parity.
- **Phase 6 (`agent-playground-10k.7`):** accessibility/responsive/i18n checklist includes these form flows.
