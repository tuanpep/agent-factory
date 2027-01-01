# 02 · Gap analysis

Classifies everything Yellow Duck has, then maps every feature the report recommends. Feature IDs F1–F54 come from
[01-current-state.md](01-current-state.md). `§` means the report. Roadmap steps (such as 1.4) are in
[05-refactor-roadmap.md](05-refactor-roadmap.md).

**Effort** is a rough size for one developer who knows the repository, not a commitment: S is up to about 3 days, M about
1–2 weeks, L about 3–6 weeks. **Priority** is the report's own (MVP, Next, Later).

## 1. Existing features, classified

The **Test** column applies the five ordered questions in §5.2; the first "yes" decides.

| # | Question | Surface |
|---|---|---|
| Q1 | Sets rules for people or agents beyond one team? | Admin Console |
| Q2 | Acts under its own identity, or uses a shared credential? | Studio, then Admin approval |
| Q3 | Can write to a company system without a person confirming? | Studio, then Admin approval |
| Q4 | Used by people outside the creator's team? | Studio |
| Q5 | Personal, or a light share in one team, with each person's own permissions? | Chat |

The test was written for agents. Where a feature is not an agent, the persona table in §5.2 breaks the tie, marked "P".

| ID | Feature | Test | Target surface | Mark | What happens | Report § |
|---|---|---|---|---|---|---|
| F1 | Conversations | Q5 | Chat | **Change** | Deleting hides content at once but keeps content-free run evidence | §5.3, §6c |
| F2 | Agent picker | Q5 | Chat | **Merge** | Becomes the quick switcher of the agent directory | §6a |
| F3 | Default agent | Q1 | Admin Console | **Change** | Becomes "company assistant", the default start in Chat | §6a |
| F4 | In-thread approvals | Q5 | Chat | **Change** | Adds "change this" as a third equal choice; also shown in Inbox | §5.4, §6a |
| F5 | Questions, connect prompts | Q5 | Chat | **Keep** | Also shown in Inbox | §6a, §6d |
| F6 | Saved approvals | Q3 | Chat | **Change** | Writes to company systems can no longer be saved as "always" at launch | §6g |
| F7 | Run progress and trace | Q5 | Chat | **Keep** | Plain-language wording; technical detail stays in Studio | §6a |
| F8 | Files, artifacts, library | Q5 | Chat | **Keep** | "Protect this strength" | §6a |
| F9 | Artifact to knowledge base | Q4 | Studio | **Change** | Chat keeps the button for private bases; adding to a company base becomes a submission. Company bases need their own review rule | §5.2, §6b |
| F10 | Personal memory | Q5 | Chat | **Keep** | Presented as a trust message | §6a |
| F11 | Thumbs up/down | Q5 | Shared | **Change** | Becomes a source for test cases | §6d |
| F12 | Search across chats | Q5 | Chat | **Keep** | Respects retention and deletion | §6a (part of library) |
| F13 | Session task list | Q5 | Chat | **Keep** | Not in the report; harmless. See 07 | none |
| F14 | OpenUI answers | Q5 | Chat | **Keep** | Not in the report; no further investment until the MVP ships. See 07 | none |
| F15 | Chat account page | Q5 | Chat | **Keep** | Gains links to "my access" | §6d |
| F16 | Agent editor | Q4 | Studio | **Change** | Adds an owner, purpose and tier header; the versioned spec is unchanged | §6b, §6c |
| F17 | Draft from a description | Q4 | Shared | **Change** | Opened to builders in the MVP; reused by Chat for personal agents in Next | §6a, §6b |
| F18 | Toolboxes | Q2 | Studio | **Change** | Risk labels drive approval tiers; company-wide approval moves to Admin | §6b |
| F19 | Connector marketplace | Q4 | Studio | **Keep** | Stays internal. A public third-party marketplace is held back | §6b, §6e |
| F20 | Library | Q4 | Studio | **Change** | Same separation-of-duties rule; platform guardrails and ceiling policies are approved in Admin | §6b, §6c |
| F21 | Knowledge bases | Q4 | Studio | **Keep** | Sensitive-data rules also cover uploads | §6b, §6c |
| F22 | Test cases | Q4 | Studio | **Change** | Opened to builders; simpler for non-developers | §6b |
| F23 | Scores and evaluations | Q4 | Studio | **Keep** | Quality reviews stay in Studio | §6b, §6e |
| F24 | Versions and rollback | Q4 | Studio | **Change** | Shared agents run only approved versions, whichever label or version is asked for | §6b, §6c |
| F25 | Release policy, comparison | Q4 | Studio | **Merge** | Becomes the evidence part of one release approval | §6b, §6c |
| F26 | Agent change requests | Q4 | Shared | **Merge** | Studio submits; the decision moves to the Admin queue | §6c |
| F27 | Triggers | Q2 | Studio | **Change** | Shared triggers run as the agent; personal schedules reach Chat in Next | §6a, §6b |
| F28 | Agent keys, integrations | Q2 | Studio | **Change** | Listed on the registry record and revoked on shutdown | §6c, §6d |
| F29 | Delegation | Q4 | Studio | **Keep** | Obeys the called agent's status and tier; better UI in Next | §6b |
| F30 | Agent and shared memory | Q4 | Shared | **Change** | Off by default for shared agents until retention is set | §6d, §6g |
| F31 | Routing, fallbacks, provider switch | Q4 | Studio | **Change** | May only choose providers and locations Admin approved | §6c, §6g |
| F32 | Manifests and CLI | P | Studio | **Keep** | The "portable definition" answer to lock-in | §5.2, §5.4 |
| F33 | MCP and A2A serving | Q2 | Shared | **Change** | Studio builds, Admin allows; only active agents are served | §6d |
| F34 | Runs and run audit | P | Studio | **Change** | Builder debugging stays; a security view opens from Admin | §6b, §6c |
| F35 | Reviews queue | Q1 | Admin Console | **Move** | Governance decisions move; quality reviews stay in Studio | §6e |
| F36 | Usage | Q1 | Admin Console | **Change** | Portfolio view in Admin; builders keep their own agents' view | §6c |
| F37 | Users | Q1 | Admin Console | **Move** | Adds SCIM and owner checks on removal | §6c, §6e |
| F38 | Service accounts, run-as | Q2 | Admin Console | **Change** | Service accounts become the base of agent identity | §5.3, §6c |
| F39 | Workspaces, members, teams | Q1 | Admin Console | **Move** | Teams become usable without workspace isolation | §6c, §6e |
| F40 | Sign-in and MFA | Q1 | Admin Console | **Move** | Settings move; sign-in itself is unchanged | §6c |
| F41 | Providers and profiles | Q1 | Admin Console | **Move** | Adds approved status and processing location | §6c, §6g |
| F42 | Permission ceiling | Q1 | Admin Console | **Move** | Adds simple risk tiers above it | §6c |
| F43 | Platform guardrails | Q1 | Admin Console | **Move** | Personal-data detection becomes the DLP policy | §6c |
| F44 | Quotas and run limits | Q1 | Admin Console | **Change** | One Spend page, plus team and test budgets | §6b, §6c |
| F45 | Audit views | Q1 | Admin Console | **Merge** | One event stream with filters and export | §6c |
| F46 | Platform settings | Q1 | Admin Console | **Move** | Split into topic pages; few settings, safe defaults | §6e, §6f |
| F47 | Workspace secrets | Q1 | Admin Console | **Move** | §6e names company-wide secrets | §6e |
| F48 | Connections | Q2 for shared, Q5 for own | Shared | **Change** | "My access" in Chat; "agent access" approved in Admin | §6d |
| F49 | Retention settings | Q1 | Admin Console | **Merge** | One policy page, with conversations, runs and legal hold added | §6c |
| F50 | Outbound webhooks | Q1 | Admin Console | **Merge** | Becomes one delivery route of audit export | §6c |
| F51 | Messaging channel | Q5 | Shared | **Change** | Admin sets up; Slack and Teams relays come in Next | §6a |
| F52 | Own account pages | Q5 | Shared | **Keep** | Same components in both sites | §6d |
| F53 | Telemetry, keyring | Q1 | Admin Console | **Keep** | Operator features. Content export is a processing location | §6c |
| F54 | Landing site | P | None | **Keep** | Outside the product surfaces. Wording follows the "AI employee" caution | §1, §6g |

**Nothing is marked Remove.** No existing feature contradicts the report strongly enough to justify breaking users.
Three (F13, F14, F54) have no place in its model and are raised in 07.

## 2. The report's features, mapped

All 52 rows of §6a–6d. Status is **Exists**, **Partial** or **Missing**, checked against code rather than copied.
"New" in Action means no usable base was found.

### §6a Chat

| Feature | Report § | Target surface | Status | Evidence paths | Action | Effort | Priority |
|---|---|---|---|---|---|---|---|
| C1 Personal assistant as default start | §6a | Chat | Partial | `apps/chat/modules/agent/components/agent-picker.tsx`, `packages/contracts/src/settings.ts:107` | **Change**: open on the company assistant; picker becomes secondary (4.4) | S | MVP |
| C2 Agent directory with "Request access" | §6a | Chat | Missing | `packages/builder/src/access.ts:63-69` (no per-agent visibility) | **New**: directory, access grants, request (4.1, 4.3) | L | MVP |
| C3 Create a personal agent by describing it | §6a, §6g | Chat | Missing in Chat | `packages/builder/src/agent-suggestion.ts`, `apps/server/src/auth/policy.ts:150-152` | **New** on the existing service; off by default, read-only (5.1) | L | Next |
| C4 Inbox: approvals, questions, results | §6a | Chat | Partial | `apps/server/src/handlers/wait.ts:39-43`, `apps/chat/lib/api-access.ts:77` | **New** screen on stored waits, plus results and read state (4.2) | L | MVP |
| C5 In-thread approve, reject or change | §5.4, §6a | Chat | Partial | `packages/ui/src/components/run-approval.tsx:132-262`, `packages/contracts/src/permission.ts:52-76` | **Change**: add a plain "Change this" to the simple form (4.2) | S | MVP |
| C6 Run progress and plain trace | §6a | Chat | Exists | `apps/chat/modules/agent/components/run-progress.tsx`, `apps/chat/modules/agent/components/run-trace.tsx` | **Keep**; wording pass | S | MVP |
| C7 Files, artifacts, library | §6a | Chat | Exists | `apps/chat/modules/agent/components/library.tsx` | **Keep** | – | MVP |
| C8 Agent profile card | §6a | Chat | Missing | `packages/contracts/src/agent.ts:12-22` (no owner or purpose) | **New**, reads the agent record (4.3) | S | MVP |
| C9 Personal memory controls | §6a | Chat | Exists | `apps/chat/modules/agent/components/memory-panel.tsx` | **Keep**; trust wording | S | MVP |
| C10 Personal schedules | §6a | Chat | Partial | `packages/builder/src/triggers.ts:115-135`, `apps/server/src/auth/policy.ts:199` | **Change**: own schedules, own permissions, results to Inbox (5.3) | M | Next |
| C11 Team lead view | §6a, §6f | Chat | Missing | `packages/contracts/src/workspace.ts:103` (lead role exists, unused for agents) | **New** (6.1); first of the Next features | L | Next |
| C12 Shared projects | §6a | Chat | Missing | `packages/builder/src/access.ts:58-61` (sessions belong to one person) | **New** (6.5) | L | Next |
| C13 Front-door routing | §6a | Chat | Partial | `packages/agent/src/engine.ts:749-790` | **Change**: the assistant routes to directory agents (6.6) | M | Next |
| C14 Slack and Teams | §6a, §6f | Chat | Partial | `packages/contracts/src/channel.ts:7-60`, `packages/builder/src/channels.ts` | **Change**: a relay for each, on the generic protocol (6.7) | L | Next |
| C15 Proactive suggestions | §6a | Chat | Missing | – | **New**, opt-in, read-only (7.2) | M | Later |

### §6b Studio

| Feature | Report § | Target surface | Status | Evidence paths | Action | Effort | Priority |
|---|---|---|---|---|---|---|---|
| S1 Natural-language builder with structured editor | §6b | Studio | Partial | `packages/builder/src/agent-suggestion.ts`, `apps/studio/app/(workspace)/agents/_components/agent-draft-page.tsx` | **Change**: open to builders; refine a draft by conversation (4.5) | L | MVP |
| S2 Tools with risk labels | §6b | Studio | Exists | `packages/contracts/src/toolbox.ts:10`, `packages/agent/src/tool.ts:114` | **Change**: risk drives approval (3.5) | M | MVP |
| S3 Shared knowledge setup | §6b | Studio | Exists | `packages/builder/src/knowledge-bases.ts` | **Keep** | – | MVP |
| S4 Test cases and evaluations | §6b | Studio | Exists, admin-only writes | `packages/builder/src/agent-tests.ts`, `apps/server/src/auth/policy.ts:189-194` | **Change**: open to maintainers; simpler form (4.5) | M | MVP |
| S5 Versions, comparison, rollback, release gate | §6b | Studio | Exists | `packages/builder/src/agent-releases.ts:226-346`, `packages/contracts/src/agent-release.ts` | **Change**: gate on for shared agents (3.4) | M | MVP |
| S6 Job description template | §6b, §6f | Studio | Missing | – | **New** (6.2) | M | Next |
| S7 Schedules, webhooks, event triggers | §6b | Studio | Exists (cron, webhook) | `packages/contracts/src/trigger.ts:23`, `packages/builder/src/triggers.ts` | **Change**: run as the agent; stop on suspend (1.4, 1.5) | M | MVP |
| S8 Builder run debugging | §5.4, §6b | Studio | Exists | `apps/studio/app/(workspace)/audit/_components/run-audit.tsx`, `packages/contracts/src/run-audit.ts` | **Change**: add "why this tool?" (4.5) | M | MVP |
| S9 Multi-agent delegation and handoff | §6b | Studio | Exists in engine | `packages/agent/src/engine.ts:749-790` | **Change**: better interface (6.6) | M | Next |
| S10 Department agent templates | §6b | Studio | Partial | `docs/proposals/marketplace.md`, `packages/builder/src/manifest-import.ts` | **New**, internal only (6.8) | M | Next |
| S11 Cost forecast and test budget | §5.4, §6b | Studio | Partial | `packages/contracts/src/settings.ts:51-65`, `packages/contracts/src/agent-release.ts:98-104` | **New** estimate and test budget (6.4) | M | Next |
| S12 Visual workflow view | §1, §6b, §6e | Studio | Missing | – | **New**, view only, fixed processes (7.1) | L | Later |

### §6c Admin Console

| Feature | Report § | Target surface | Status | Evidence paths | Action | Effort | Priority |
|---|---|---|---|---|---|---|---|
| A1 Agent registry with required owner | §5.4, §6c | Admin Console | Missing | `packages/contracts/src/agent-spec.ts:243-299`, `packages/builder/src/agent-definitions.ts:363-374` | **New** record beside the agent (1.1, 1.2, 2.2) | L | MVP |
| A2 Agent identity and credentials | §5.3, §6c | Admin Console | Missing | `packages/contracts/src/connection.ts:9-11`, `apps/server/src/handlers/user.ts:256-275` | **New**: agent principal and agent-owned connections (1.5) | L | MVP |
| A3 Approval queue for shared agents | §6c | Admin Console | Partial, toolboxes only | `apps/studio/app/(workspace)/reviews/_lib/queue.ts:1-2`, `packages/builder/src/agent-changes.ts:333-425` | **Merge** into one queue, with a new `approver` duty (2.3) | L | MVP |
| A4 SSO, MFA, roles and teams | §6c, §6e | Admin Console | Exists, in Studio nav | `apps/studio/app/(workspace)/_components/shell-nav.ts:80-137` | **Move** (2.1) | M | MVP |
| A5 Permission ceiling and risk tiers | §1, §6c | Admin Console | Partial | `packages/builder/src/policy-ceiling.ts`, `packages/agent/src/permission/policy.ts:97-99` | **Change**: tiers compile into the ceiling (3.5) | M | MVP |
| A6 Pause, suspend and shut down | §6c | Admin Console | Partial, per run | `apps/server/src/handlers/run.ts`, `packages/builder/src/admission.ts:129-130` | **New** per-agent control (1.4) | M | MVP |
| A7 Audit log and export | §6c | Admin Console | Partial | `packages/builder/src/audit.ts:54-188`, `packages/contracts/src/audit.ts:51-192` | **Merge** into one stream and push it out (1.3, 2.5) | L | MVP |
| A8 Spend limits by team, person, agent | §6c | Admin Console | Partial, no team | `packages/contracts/src/settings.ts:58-65`, `packages/agent/src/loop.ts:1879-1880` | **Change**: add team, one page (3.6) | M | MVP |
| A9 Model providers and allowed models | §6c, §6g | Admin Console | Exists | `packages/builder/src/providers.ts`, `packages/contracts/src/provider.ts` | **Move**, and add approval (2.1, 3.2) | S | MVP |
| A10 SCIM user provisioning | §6c, §6f | Admin Console | Missing | `packages/builder/src/identity-store/postgres.ts` | **New** (2.4) | L | MVP |
| A11 Retention and legal hold | §6c, §6g | Admin Console | Partial | `packages/contracts/src/settings.ts:141-142`, `packages/contracts/src/settings.ts:326-327`, `packages/builder/src/sampling.ts:71-73` | **Merge**, and add conversations, runs and hold (3.1) | L | MVP |
| A12 Residency and processing locations | §6c, §6g | Admin Console | Partial | `packages/contracts/src/provider-switch.ts:57-62`, `packages/contracts/src/provider.ts` | **New** location on every processor and every other exit (3.2) | M | MVP |
| A13 Sensitive-data rules (DLP) | §6c, §6g | Admin Console | Partial: detection exists, opt-in | `packages/contracts/src/guardrail.ts:59-78`, `packages/contracts/src/settings.ts:148-151` | **Change**: a default policy, more stages (3.3) | M | MVP |
| A14 Separation of duties on release | §6c, §6g | Studio submits, Admin approves | Partial | `packages/builder/src/agent-changes.ts:343-344`, `packages/builder/src/agent-releases.ts:226-256`, `packages/builder/src/toolboxes.ts:2132-2178`, `packages/builder/src/admission.ts:156-169` | **Change**: cover every approval route and check again when a run starts (3.4) | L | MVP |
| A15 Evidence pack per version | §6c, §6g | Studio builds, Admin exports | Partial | `packages/contracts/src/release.ts:87-113`, `packages/contracts/src/agent-release.ts:82-109` | **New** export of existing facts (3.7) | M | MVP |
| A16 Portfolio analytics | §6c | Admin Console | Partial | `packages/contracts/src/usage.ts:8-36` | **Change**: add outcomes (6.4) | M | Next |
| A17 Discovery of agents built elsewhere | §6c, §6f | Admin Console | Missing | – | **New** (7.3) | L | Later |

### §6d Shared

| Feature | Report § | Target surface | Status | Evidence paths | Action | Effort | Priority |
|---|---|---|---|---|---|---|---|
| X1 Promote personal to shared | §6d, §7 | Chat submits, Studio completes | Missing | – | **New** on one record (5.2) | L | Next |
| X2 Hire flow | §5.3, §6d | Chat, Admin, Studio | Missing | – | **New** (6.2) | L | Next |
| X3 Probation and graduated autonomy | §5.3, §6d, §7 | Studio, Admin, Chat | Missing | `packages/builder/src/release-gate.ts` (evidence checks to reuse) | **New** (6.3) | L | Next |
| X4 Feedback to test case | §6d | Chat, Studio | Partial | `apps/chat/modules/agent/components/run-actions.tsx:114-155`, `packages/builder/src/case-drafts.ts` | **Change**: link the two (5.4) | M | Next |
| X5 Memory policy | §6d, §6g | Chat, Studio, Admin | Partial | `packages/contracts/src/memory.ts:105-121`, `packages/builder/src/memory-policy.ts` | **Change**: shared-agent default off in 3.1; full policy in 6.9 | M | Next |
| X6 Connections to business apps | §6d | Chat, Studio, Admin | Exists | `apps/chat/modules/agent/components/connect-prompt.tsx`, `packages/builder/src/connections.ts:546-626` | **Change**: label "my access" and "agent access" (1.5, 4.3) | M | MVP |
| X7 MCP and A2A | §6d | Studio builds, Admin allows | Exists | `apps/server/src/mcp/server.ts`, `apps/server/src/a2a/server.ts` | **Change**: per-agent allowance in Admin (2.2) | S | MVP |
| X8 Offboarding and ownership transfer | §5.3, §6d | Chat, Admin | Missing | `apps/server/src/handlers/user.ts:192-228`, `packages/builder/src/agent-definitions.ts:281-308` | **New** (6.10); the minimum lands early in 1.3 and 2.4 | L | Next |

**Totals:** 15 Chat, 12 Studio, 17 Admin and 8 shared rows, 52 in all. 32 are MVP, 17 Next and 3 Later.

## 3. The largest gaps

1. **Accountability has no data model** (A1, A2). Every other control needs an owner, an identity and a status.
2. **Evidence can be destroyed by ordinary actions** (A7, A11). The report does not list this. It undermines the audit,
   legal hold and offboarding rows it does list, so the plan fixes it first.
3. **Release approval can be skipped** (A3, A14). Closing the admin exemption alone would leave direct publishing open.
4. **An agent with its own identity could be answered only by admins** (C4, A2), because the answerer is the run's user.
   Inbox routing and agent identity must be designed together.
5. **No per-agent access** (C2). A directory with "Request access" needs something to grant.
