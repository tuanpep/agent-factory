# Design: Studio redesign around the release lifecycle

Status: approved to build (2026-12-24) · Repository snapshot `5dd6583`. Extends the approved
[design language](studio-design-language.md) and [form UX](studio-forms-ux.md). Work is tracked in beads.

**Decision:** keep the current visual system and rebuild the structure. Every versioned resource gets the same
workbench, organized by lifecycle: **Build → Test → Release → Operate**. The sidebar drops from 18 destinations to 12.

## Why structure, not a new look

The 21 December redesign (`f196592`) applied the chosen tokens, triage home and three-pane agent editor. Features added
since then each took a new tab or section. The result was checked on 24 December in the running app, as an admin, in
Vietnamese at 1440×900, with one agent-editor check at 390×844. Sample data was small: 2 agents and 1 task with a child run.

| Observed | Consequence |
| --- | --- |
| The agent editor rail lists 19 items: 9 scroll links and 10 tabs, in one column. The design canvas had 8. | Two kinds of navigation look alike. On a phone they fill most of the first screen before any field. |
| In Vietnamese, the `tests` and `test` tabs are both "Kiểm thử". English has "Tests" and "Test". | Users cannot tell saved test cases from a trial run. |
| The editor is 4,135 px tall with 36 visible inputs. `/agents/new` is 3,889 px with 29. | Creating a first agent means facing every option at once. |
| The header button says "Save" but saves a draft. Publish is on the Versions tab; production is a label moved by a second form there. | It is unclear when a change goes live. |
| Agents, toolboxes and registry items each build their own versions UI: five panels, about 3,900 lines. Toolboxes also have their own 1,176-line change-request panel, beside a shared one. | The same job looks and works differently in three places. |
| The sidebar has 18 links. At 900 px high the Account group is cut off behind the user row. | Personal settings compete with daily work and are partly hidden. |
| Home showed a 0% success rate and a failed run, while "Needs attention" said nothing needed attention. | The triage list misses the most urgent signal. |
| In the catalog at 1440 px, risk badges shrink to one letter and permission badges to "Cho …". | The safety information is the part that gets cut. |
| `Components.fields.fallbacks` and `.maxCost` are missing in both languages (`field-issue-summary.tsx`). | Existing bug: error labels cannot resolve. Fix it first, separately. |

## What comparable products do

| Source | Pattern | Use here |
| --- | --- | --- |
| [Copilot Studio](https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/preview-overview) | Preview (try it) is separate from Evaluate (repeatable tests). Trace items link back to Build. | Same split and names. Trace links open the setting responsible. |
| [Agentforce Builder](https://trailhead.salesforce.com/content/learn/modules/new-agentforce-builder-quick-look/explore-the-new-agentforce-builder) | Explorer, canvas, preview. Save, commit version and activate are distinct. | Keep three panes. Name each step after its effect. |
| [Google CX Agent Studio](https://docs.cloud.google.com/gemini-enterprise-cx/cx-agent-studio/version) | A versions pane shows the draft as a diff and marks the live version. | Release opens on "draft vs live". |
| [Glean](https://docs.glean.com/agents/agent-development-lifecycle/manage-drafts-versions-and-rollbacks) | Pending approval is a visible version state. | Show reviews in the version timeline. |
| [GitLab Pajamas](https://design.gitlab.com/usability/navigation-sidebar) | Two navigation levels at most, 1–2 word names. | Sidebar plus page tabs, nothing deeper. |
| [NN/g on tabs](https://www.nngroup.com/articles/tabs-used-right/) | Do not mix page navigation and in-page tabs in one control. | Tabs on top; section links only inside Build. |

We chose the lifecycle workbench over two alternatives. A **node canvas** suits fixed workflows, but these agents are
declared by settings and choose their own steps. **Restyling the current screens** is cheaper but leaves every problem above.

## Navigation

All URLs keep working. Merged destinations become tabs over the existing routes.

| Group | Destinations | Change |
| --- | --- | --- |
| — | Home | Adds failed runs and unconfirmed writes to "Needs attention" |
| Build | Agents · Tools · Library · Knowledge | Tools holds Toolboxes and Catalog as tabs. Library is the registry |
| Operate | Runs · Reviews · Usage | Runs becomes investigation only |
| Studio switch | Admin | Shown only to people who may open Admin. Company controls live at `/admin`, with their own menu: People, Models, Limits, Settings and Audit. Workspace admins see members, teams and workspace secrets. Old addresses redirect. Reviews stay in Studio until the approval queue moves them |
| Account menu | Security · Secrets · Connections · Sessions · Access tokens | Leaves the sidebar for one Account settings area with its own tabs |

This departs from two earlier plans. The [consolidation proposal](studio-consolidation.md) has an Integrations group for
tools, connections and providers; here each sits with the person who manages it. The canvas folds Registry into Catalog;
here they stay apart, because one lists callable tools and the other holds reusable content.

Contributors see Runs too: the API already limits the run list to their own runs. Opening an Admin address is refused unless the session is an install admin, or a workspace admin opening members, teams or workspace secrets.

## The workbench

One frame serves agents, toolboxes and library items.

- **Header:** name, health, and one plain status line: "v12 is live · draft has 3 changes". One primary action, chosen by
  state: *Save draft* → *Publish v13* → *Make v13 live*, or *Submit for review* where approval is required. If automatic
  promotion is on, the publish button says "Publish and make live". Export, copy and delete move to an overflow menu.
- **Tabs:** at most five, always directly above the content.
- **Side panel (agents):** *Try it* runs the saved draft; *What will run* shows the resolved configuration. Today the
  second is the tenth tab, far from the settings that shape it.

| Tab | Agent | Toolbox | Library item |
| --- | --- | --- | --- |
| Build | Instructions, model, tools, knowledge and skills, inputs and outputs, memory, permissions | General, sources, authentication, operations | Content, files |
| Test | Saved cases, release comparison, sampled scores | Operation test, saved tests | Guardrail bench, where supported |
| Release | Draft vs live, versions, labels, change requests | Same, with review decisions | Same |
| Operate | Recent runs, triggers, stored memories | Agents using it | Agents using it |
| Settings | Name, category, maintainers | Maintainers and existing settings | Maintainers |

**Shared look, separate rules.** Release must state the real effect for each type. An agent rollback moves a label. A
toolbox rollback publishes a new patch version. A library item reaches a published agent only when that agent is published
again: an agent release keeps its part versions, so a guardrail edit does not apply to it either, and guardrail labels
change nothing. A newly added platform guardrail and stricter ceiling rules apply at once. Saving a library item
publishes it, so its primary action is *Save and publish*, not *Save draft*.

**Build shows seven sections, not nine.** Routing moves under Model, and inputs join outputs. Each section link shows its
error count. Optional sections start collapsed with a one-line summary, such as "Memory · off".

**Creating an agent takes three fields:** name, instructions and model. Tools are optional. Saving opens the full
workbench, ready to try.

**Agents have no review step of their own.** The only gate is a release policy on a label, so a guarded `production`
offers *Check release* (the release comparison) instead of *Submit for review*. Creating an agent publishes version 1.
Triggers and stored memories are admin-only on the server, so maintainers who are not admins do not see them.

## Other screens

- **Home:** failed runs, broken agents, pending reviews, then drafts. Success rate shows its sample size.
- **Lists:** the name opens the item; other actions go in a row menu. Risk and permission columns never shrink; the
  description does.
- **Runs:** order is outcome and reason, then timeline, then cost, then identifiers and hashes behind "Technical details".
- **Phone:** reading, trying, approving and rolling back work fully. Section links become one select. Long edits work but
  are not optimized.

## Visual rules

Keep the [nextjs-mantine-antd](https://github.com/tuanpep/nextjs-mantine-antd) tokens: brand `#3E57D0`, 13 px text, 32 px
controls, 4 px grid, light and dark. Four refinements:

1. One filled button per screen. Selected filters use a neutral fill, so they stop competing with the primary action.
2. Green, yellow and red mean state only. A zero count is never red. Badge only what needs a decision; "Ready" repeated on
   every row becomes plain text.
3. Section headings and dividers replace most bordered cards inside Build.
4. Move the overrides in `studio.css` that target Mantine classes into theme or component styles where possible.

## Delivery

Home and run detail run beside phase 1. Agents and toolboxes run in parallel after phase 2. Release follows both,
then the final pass. Phase 3 is the largest and riskiest.

| Phase | Work | Done when |
| --- | --- | --- |
| 0. Fix | Fix the missing labels and duplicate Vietnamese tab name | No missing-message errors; the two test tabs have different names |
| 1. Navigation | New sidebar, account area, merged destinations | Every old URL, including `?tab=`, resolves; both roles and languages checked; nothing cut off at 768 px high |
| 2. Workbench frame | Shared header, tabs, status line and state-based action. Library items move first, as the smallest editor | Library editing keeps all behavior in the new frame |
| 3. Agents | Build, side panel, short create form, Test and Operate | At most 5 tabs and 7 section links; the first field is visible on a phone without scrolling |
| 4. Release | One version timeline, diff and change-request view, with a small adapter per resource type | The separate panels are gone; tests prove the three rollback rules above |
| 5. Toolboxes and Runs | Move toolboxes to the frame; reorder run detail; fix table columns | Risk and permission text is readable at 1280 px in both languages |
| 6. Home and polish | Triage changes, dark mode, keyboard and screen-reader pass | WCAG 2.2 AA checked on the main paths; old components removed |

Rules for every phase:

- No server, contract or permission change. If a design needs one, split it out for separate approval.
- Keep unsaved-change warnings, revision conflicts, re-authentication, admin checks and write-only secrets.
- Update English and Vietnamese together, and design with the longer label.
- Run `bun run check` and `bun run test`, then compare screenshots of the changed screens in both languages and themes.
- Consolidation waves 8–10 are still open. Coordinate before editing the same Studio files.

**Measure the result** with five tasks before phase 1 and after phase 6: create and try an agent, find why a run failed,
publish and make live, roll back, approve a toolbox. Record completion, time and wrong turns. No baseline exists yet.

## Open questions

1. Who uses Studio most: administrators or contributors? This plan assumes administrators who build agents.
   [Users and access](../profile/02-users.md) lists the real users as unknown.
2. Do contributors need Connections often enough to keep it in the sidebar? This plan assumes not.
