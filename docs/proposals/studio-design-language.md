# Design: Xone Studio design language (configuration console)

Status: approved (2026-12-19). Source of truth for the Studio UI language and template pass. Complements
[Studio forms UX](studio-forms-ux.md) (field behaviour). The [console rebuild](studio-console.md) is historical
context for information architecture, routes and delivery, not a competing design specification.
No server or contract change.

## Product shape

Studio is the signed-in **configuration console** where people build agents and the parts they share. Chat is where
people run agents. This pass stays a console: P4 home, P1 catalogs and queues, P2 detail, P3 editors, P5 settings, P7
exceptions. A P8 graph/chat “shape and prove” workspace is out of scope until the server supports it.

Job of the product: **configure and govern agent building blocks**.

## Language

The visual system is already in `@xone/ui`: Ant Design values on Mantine, compact 14px body / 32px controls, brand seed
`#3e57d0`, light and dark via the shared root. Studio consumes those tokens. It does not mount a second theme, invent a
palette, or restyle Chat.

Ant values → Studio ship rules:

| Value       | Ship as                                                                      |
| ----------- | ---------------------------------------------------------------------------- |
| Natural     | One job per route. Shell and page header stay still while content loads      |
| Certain     | Same template for the same job across modules                                |
| Meaningful  | One primary action per region. Status is text plus colour via `StatusBadge`  |
| Growing     | Essentials first. Advanced JSON, limits and rare fields behind disclosure    |

Review tests (FE DevKit `@fe-ui`): Focus, Familiarity, Trust, Proximity, Progressive depth, Feedback, Accessibility,
Restraint. Clean UI copy from `apps/chat/AGENTS.md` applies: labels over blurbs; help only beside an ambiguous decision.

Stay out: marketing chrome, decorative colour, card-as-grouping, hint spam, a live-run workspace.

## Spacing

FE DevKit tiers mapped onto the shared 4px Mantine grid. Do not retoken Chat.

| Tier | px | Token | Use                                                      |
| ---- | -- | ----- | -------------------------------------------------------- |
| T0   | 8  | `sm`  | Same visual unit: label to control, icon to text, fields |
| T1   | 16 | `lg`  | Related blocks: header to toolbar, fields in a section   |
| T2   | 24 | `xl`  | Sections: between form groups, page regions              |

`xs` (4px) and `md` (12px) remain intra-component micro steps, not hierarchy tiers.

## Templates and routes

| Route                         | Pattern                         | Notes                                              |
| ----------------------------- | ------------------------------- | -------------------------------------------------- |
| `/`                           | P4 workbench                    | Role-aware shortcuts and attention. No module blurbs |
| `/agents`, `/toolboxes`, `/registry`, `/catalog` | P1 browse            | Full-width table. URL filters persist              |
| `/agents/new`, `/agents/[id]` | P3                              | Capped editor, sticky save                         |
| `/toolboxes/new`, `/toolboxes/[id]` | P3 / P2c tabs            | Versions tab is the review document (P2b actions)  |
| `/registry/new`, `/registry/[id]` | P3                           | Kind fields on the editor                          |
| `/catalog/[tool]`             | P2a                             | Read-only compiled tool. List `q`/`category` on back |
| `/reviews`                    | P1 work queue                   | Row opens `/toolboxes/[id]?tab=versions` to decide |
| `/providers`, `/users`        | P1 → P3 `/new` and `/[id]`      | List is find; create/edit is a route               |
| `/secrets`                    | P1 → `/secrets/new` P3          | Write-only value. No secret read                   |
| `/ceiling`                    | P5                              | &lt;7 fields, explicit save                        |
| `/audit`                      | P1 with filter form             | Compact table, export                              |
| `/login`                      | Focused sign-in                 | No console chrome                                  |

Density: compact on lists and queues. Comfortable only on short P5 forms. One density per page.

Lists: full-width `PageContainer`, no wrapping Card. The table is the bordered region. Editors keep existing
`PageContainer` widths and `EditorGrid`.

## Surfaces

Primary entities live on routes. Modal for confirm, delete, reload, and password reset. Do not decide a toolbox review
from the queue. Password reset stays a modal (short, blocking). Catalog `?tool=` redirects to `/catalog/[tool]`.

## Copy

Labels only. Keep hints that are real constraints: password length, last matching rule wins, write-only secrets,
`${env:NAME}`, host allowlists, destructive confirmation. Drop section blurbs that repeat the heading.

## Behaviour kept

Session cookie, 401 → `/login`, AdminOnly as UX only, write-only secrets and provider keys. Admin writes agents,
registry, providers and users. Toolbox owner/admin manage; contributor submit; admin approve on the toolbox document.
Compare-and-set toolbox writes, 409 reload, dirty guard, sticky save. Catalog `q`/`category`; registry `kind`/filters;
reviews `state`. Confirm destroy/publish/rollback.

Users have no `GET /api/users/:id`. The edit route loads `user.list` and finds the row. Providers use `provider.get`.

## Out of scope

P8 workspace, Chat redesign, new UI kit, feature flags, Playwright, cache/hook restructure (`agent_playground-2gv`),
server or contract changes.
