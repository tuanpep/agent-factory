# Design: layout anatomy for the full redesign

Status: draft, for review. Covers Studio, Chat, the focused screens and Landing. It fixes regions, names, sizes and
responsive behaviour before any screen is drawn. It does not choose colours, type or component styling.

## Ground rules

- **Library:** Mantine 9.9 components with the design library's values: 13px body, 4px radius, 32px controls, 4px grid,
  Phosphor icons. The code still ships 14px, 6px and Tabler icons, so building a screen includes moving `@xone/ui` to
  these values. A part that Mantine does not have is composed from Mantine parts and listed under [Patterns](#patterns).
- **One vocabulary:** a region has the same name on the canvas, in this file and in code.
- **Breakpoints:** Mantine defaults. `sm` 48em shows the sidebar, `lg` 75em shows the side panel.
- **Artboards:** 1440×900 (desktop), 1024×768 (no side panel), 390×844 (phone).
- **Landing** keeps its own rules: plain CSS, works without JavaScript, no product screens. It gets anatomy here but
  does not use the Mantine library.

## Shell families

| Shell        | Used by                                                     | Regions                          |
| ------------ | ----------------------------------------------------------- | -------------------------------- |
| **App**      | Studio and Chat, signed in                                  | Sidebar, Page bar, Main, Panel, Dock |
| **Focus**    | Sign-in, password reset, invite, OAuth consent, error pages | Brand, one column                |
| **Document** | Landing                                                     | Top bar, stacked bands, footer   |

## App shell

Studio and Chat share one frame. They differ in what fills the sidebar, main and panel.

```
┌────────────┬───────────────────────────────────────────────┬──────────────┐
│ S1 Brand   │ P1 Page bar                                   │ R1 Panel bar │
│ S2 Switch  ├───────────────────────────────────────────────┼──────────────┤
│ S3 Search  │                                               │              │
│            │ M  Main (scrolls)                             │ R2 Panel     │
│ S4 Nav     │      content column, centred when capped      │    (scrolls) │
│  (scrolls) │                                               │              │
│            ├───────────────────────────────────────────────┤              │
│ S5 Account │ D  Dock (optional)                            │              │
└────────────┴───────────────────────────────────────────────┴──────────────┘
    240                        fluid                              360
```

| Region        | Size                     | Holds                                     | Studio                    | Chat                          |
| ------------- | ------------------------ | ----------------------------------------- | ------------------------- | ----------------------------- |
| S1 Brand      | 48 high                  | Duck mark, app name, collapse             | same                      | same                          |
| S2 Switch     | one control              | Workspace; hidden when there is only one  | same                      | same                          |
| S3 Search     | one control              | Opens search and commands (Ctrl K)        | Command palette           | Master search                 |
| S4 Navigation | grows, scrolls           | Primary destinations or history           | Home, Build, Operate, Govern | New chat, Library, agents, sessions |
| S5 Account    | one row                  | Avatar, name, role; opens account menu    | same                      | same                          |
| P1 Page bar   | 48 high                  | Breadcrumb or title, status, page actions | Title and one primary action | Session title, agent, activity |
| M Main        | fluid                    | The page template                         | See below                 | Transcript or Library         |
| D Dock        | fits content             | Controls that must stay reachable         | Sticky save               | Composer and task list        |
| R Panel       | 320 to 400, default 360  | Context about the thing in Main           | Try the agent             | Run activity                  |

Collapsed sidebar is a 56 rail: icons with tooltips, never removed.

### Responsive

| Width        | Sidebar                 | Panel              | Page bar                            |
| ------------ | ----------------------- | ------------------ | ----------------------------------- |
| ≥ 75em       | 240 or rail             | Docked column      | Full                                |
| 48em to 75em | 240 or rail             | Drawer from right  | Full                                |
| < 48em       | Drawer from left        | Full-screen drawer | Menu button, title, one action, overflow. 56 high, 44 targets |

### Scrolling and layers

The frame is `100dvh` and never scrolls as a whole. Sidebar navigation, Main and Panel each scroll alone. Page bar and
Dock stay put. Layers from the bottom: page, sticky bars, drawer, modal or command palette, notification.

## Page templates

Each route uses exactly one. Slot order is fixed; an unused slot takes no space.

| Template     | Slots, top to bottom                                          | Main width      | Routes                                               |
| ------------ | ------------------------------------------------------------- | --------------- | ---------------------------------------------------- |
| **Overview** | Attention, shortcuts, recent                                  | 1040            | Studio home                                          |
| **List**     | Area tabs, toolbar (search, filters), table or empty state, paging | full       | Agents, tools, library, knowledge, runs, reviews, users, providers, teams, members |
| **Workbench**| Health and status line, Build/Test/Release/Operate/Settings tabs, section switch, content | 880 (tools 1040) | One agent, toolbox or library item |
| **Form**     | Sections, sticky save in Dock                                 | 760             | Every `/new`, one user, one provider, one connection |
| **Settings** | Area tabs, sections, explicit save                            | 640             | Limits, platform settings, account                   |
| **Detail**   | Summary, read-only sections                                   | 880             | Catalog tool                                         |
| **Thread**   | Messages; composer in Dock                                    | 768 (48rem)     | Chat                                                 |

Widths are maxima. Every column has 16 side padding, 12 on a phone.

States belong to the template, not the page: loading, empty, filtered empty, error with retry, no permission.

### Focus shell

One centred column, 360 wide (420 for consent): brand, heading, fields, one primary action, secondary links.

### Document shell

Top bar (brand, section links, language, open Chat, open Studio; a menu on a phone), then hero, features, production
line, people, specs, self-host, questions, closing call, footer.

## Spacing

| Token | px | Use                                          |
| ----- | -- | -------------------------------------------- |
| `sm`  | 8  | Parts of one unit: label and control         |
| `lg`  | 16 | Related blocks: header to toolbar, fields    |
| `xl`  | 24 | Sections and page regions                    |

## Mantine mapping

| Region or part    | Mantine                                                   |
| ----------------- | --------------------------------------------------------- |
| Frame             | `AppShell` (`layout="alt"`: sidebar and panel full height) |
| Sidebar           | `AppShell.Navbar`, `AppShell.Section`, `ScrollArea`, `NavLink` |
| Page bar          | `AppShell.Header`, `Breadcrumbs`, `Title`, `Group`        |
| Panel             | `AppShell.Aside`; `Drawer` below `lg`                     |
| Dock              | `AppShell.Footer`, or a sticky block inside Main          |
| Capped column     | `Container` or `Box maw`                                  |
| Tabs and sections | `Tabs`, `SegmentedControl`                                |
| Table             | `Table`, `Table.ScrollContainer`, `Pagination`            |
| Overlays          | `Modal`, `Drawer`, `Menu`, `Popover`                      |

## Patterns

Composed parts to draw once as library components: `Sidebar`, `AccountRow`, `PageBar`, `AreaTabs`, `ListToolbar`,
`DataTable`, `EmptyState`, `FormSection`, `StickySave`, `WorkbenchHeader`, `Composer`, `RunCard`.

## What changes from today

| Today                                                                 | Target                                  |
| --------------------------------------------------------------------- | --------------------------------------- |
| Studio uses `AppShell`; Chat has its own CSS grid                     | One frame for both                      |
| Sidebar is 220 in Studio, 17rem (272) in Chat                         | 240 in both                             |
| Studio has a header across the top; Chat has a bar over Main only     | Sidebar full height, page bar over Main |
| Studio titles scroll inside the page                                  | Title and primary action in the page bar |
| Language select sits in the Studio header                             | Moves to the account menu               |
| Chat has no rail; its sidebar disappears when collapsed               | Rail in both                            |

## To decide

1. Is the one shared frame right, or should Chat stay visibly lighter than Studio?

Decided: where the design library and the code differ, the library wins. This replaces the values in the approved
[design language](studio-design-language.md).

## Order of drawing

1. Tokens and library components.
2. App shell at the three artboard sizes, empty regions labelled.
3. One artboard per template.
4. Real screens: Chat thread, agent workbench, agents list, sign-in.
5. The remaining routes, then Landing.
