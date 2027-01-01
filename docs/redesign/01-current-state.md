# 01 · Current state

What Yellow Duck does today, read from source at commit `5f61f73` (31 December 2026). This is the baseline that
[02-gap-analysis.md](02-gap-analysis.md) classifies.

**How to read it.** Every claim names a file, relative to the repository root. `path:10-20` means those lines at
`5f61f73`. Nothing here was run: no tests, no server. Behavior marked *unverified* was not traced to the end. "Report"
means *Chat vs Studio: how to split an enterprise AI agent platform*, and `§` always refers to it.

## 1. Repository map

A Bun + Turborepo monorepo. Dependencies point one way: `contracts <- agent <- tools <- builder <- apps` (`AGENTS.md`).

| Part | Path | Holds |
|---|---|---|
| Contracts | `packages/contracts/src` | Zod shapes, route definitions (`packages/contracts/src/api/`), typed client, prefixed UUIDv7 IDs (`packages/contracts/src/id.ts:8-59`) |
| Engine | `packages/agent/src` | Run loop, permissions, waits, guardrails, delegation, model adapters, run store |
| Built-in tools | `packages/tools/src` | Core tools behind a native toolbox source |
| Builder | `packages/builder/src` | Agents, versions, releases, toolboxes, knowledge, memory, connections, triggers, workspaces, audit, identity stores |
| UI kit | `packages/ui/src` | Shared Mantine components, including the approval prompt |
| Server | `apps/server/src` | Hono HTTP API, auth, MCP and A2A endpoints, telemetry, sweeps |
| Chat | `apps/chat` | Next.js site for employees |
| Studio | `apps/studio` | Next.js site for builders **and** administrators |
| Landing, CLI | `apps/landing`, `apps/cli/src/cli.ts` | Marketing site; manifest CLI |
| Deployment | `Dockerfile`, `docker-compose.yml`, `docker-compose.prod.yml`, `deploy/` | Self-hosted, PostgreSQL and S3-compatible storage |

Three structural facts shape the plan:

1. **One admission point.** People, triggers, channels, AG-UI, A2A and MCP all start runs through `admitRun`
   (`packages/builder/src/admission.ts:94-230`; callers in `packages/builder/src/triggers.ts:86`,
   `packages/builder/src/channels.ts:206`, `apps/server/src/handlers/run.ts:107`, `apps/server/src/handlers/session.ts:107`,
   `apps/server/src/handlers/ag-ui.ts:114`, `apps/server/src/a2a/server.ts:370`, `apps/server/src/mcp/server.ts:775`).
   Delegated runs are the exception: they start inside the engine (`packages/agent/src/engine.ts:749`).
2. **Default-deny routes.** Every route has a policy in one matrix (`apps/server/src/auth/policy.ts:12-330`).
3. **Migrations are append-only `STEPS` per store** (for example `packages/builder/src/agent-store/postgres.ts:16-339`).

## 2. Feature audit

"Surface today" is where a person meets the feature. The IDs (F1…) are reused in 02.

### Chat

| ID | Feature | Exact paths | Persona | Surface today |
|---|---|---|---|---|
| F1 | Conversations: history, pin, archive, branch, delete | `apps/chat/modules/agent/components/conversation-history.tsx`, `apps/server/src/handlers/session.ts` | Employee | Chat |
| F2 | Agent picker with pinned and recent groups | `apps/chat/modules/agent/components/agent-picker.tsx:21-67` | Employee | Chat |
| F3 | Platform default agent setting | `packages/contracts/src/settings.ts:107`, `packages/builder/src/admission.ts:123` | Employee, admin | API/settings |
| F4 | In-thread approvals (approve, reject) | `apps/chat/modules/agent/components/run-approvals.tsx:29-44`, `packages/ui/src/components/run-approval.tsx:194-218` | Employee | Chat |
| F5 | In-thread questions and connect prompts | `apps/chat/modules/agent/components/run-approvals.tsx:45-64`, `apps/chat/modules/agent/components/connect-prompt.tsx` | Employee | Chat |
| F6 | Saved approvals ("always allow") | `apps/chat/modules/agent/components/saved-approvals.tsx`, `packages/contracts/src/permission.ts:119-131` | Employee | Listed and removed in Chat; created from Studio or the API, since Chat's prompt offers no "always" |
| F7 | Run progress, steps, trace, cancel | `apps/chat/modules/agent/components/run-progress.tsx`, `apps/chat/modules/agent/components/run-trace.tsx` | Employee | Chat |
| F8 | Files, artifact preview, library | `apps/chat/modules/agent/components/library.tsx`, `apps/chat/modules/agent/components/run-artifacts.tsx`, `packages/builder/src/artifacts.ts` | Employee | Chat |
| F9 | Copy an artifact into a knowledge base | `apps/chat/modules/agent/components/promote-artifact-dialog.tsx` | Employee | Chat |
| F10 | Personal memory: review, edit, export, delete, opt out | `apps/chat/modules/agent/components/memory-panel.tsx`, `apps/server/src/handlers/memory.ts` | Employee | Chat |
| F11 | Thumbs up/down | `apps/chat/modules/agent/components/run-actions.tsx:114-155` | Employee | Chat |
| F12 | Search across chats | `apps/chat/modules/agent/components/master-search.tsx`, `apps/server/src/handlers/search.ts` | Employee | Chat |
| F13 | Session task list | `apps/chat/modules/agent/components/task-panel.tsx`, `packages/contracts/src/task-list.ts` | Employee | Chat |
| F14 | Generated interactive answers (OpenUI) | `apps/chat/modules/agent/components/run-openui.tsx`, `packages/builder/src/openui.ts` | Employee | Chat |
| F15 | Account page | `apps/chat/modules/account/account-page.tsx` | Employee | Chat |

### Studio: build

| ID | Feature | Exact paths | Persona | Surface today |
|---|---|---|---|---|
| F16 | Agent editor and draft page | `apps/studio/app/(workspace)/agents/_components/agent-editor.tsx`, `packages/contracts/src/agent-spec.ts:243-299` | Builder | Studio |
| F17 | Draft an agent from a description | `packages/builder/src/agent-suggestion.ts`, `packages/contracts/src/agent-suggestion.ts:9-45`; admin-only route `apps/server/src/auth/policy.ts:151` | Admin only | Studio |
| F18 | Toolboxes: HTTP and MCP tools, risk labels, versions, reviews | `packages/builder/src/toolboxes.ts`, `packages/contracts/src/toolbox.ts:10` | Pro developer | Studio |
| F19 | Marketplace of connector definitions | `packages/builder/src/marketplace.ts`, `apps/studio/app/(workspace)/marketplace/page.tsx` | Pro developer | Studio |
| F20 | Library: prompts, skills, policies, MCP servers, guardrails; plugin import/export | `packages/builder/src/registry-items.ts`, `apps/studio/app/(workspace)/registry/page.tsx` | Pro developer | Studio |
| F21 | Knowledge bases, private or company-wide | `packages/builder/src/knowledge-bases.ts`, `packages/builder/src/access.ts:98-108` | Builder | Studio |
| F22 | Test cases, generated cases, repeated trials | `packages/builder/src/agent-tests.ts`, `packages/builder/src/case-drafts.ts`; admin-only writes `apps/server/src/auth/policy.ts:189-194` | Admin only | Studio |
| F23 | Scores, sampled evaluation, past scoring | `packages/builder/src/scores.ts`, `packages/builder/src/sampling.ts` | Pro developer | Studio |
| F24 | Versions, diff, labels, weighted labels, rollback | `packages/builder/src/agent-releases.ts:226-339`, `apps/studio/app/(workspace)/agents/_components/release-panel.tsx` | Pro developer | Studio |
| F25 | Release policy and comparison report | `packages/contracts/src/agent-release.ts:18-109`, `packages/builder/src/release-gate.ts` | Pro developer | Studio |
| F26 | Agent change requests | `packages/builder/src/agent-changes.ts:333-425`, `apps/studio/app/(workspace)/agents/_components/agent-changes.tsx` | Pro developer | Studio |
| F27 | Triggers: cron, webhook | `packages/builder/src/triggers.ts`, `packages/contracts/src/trigger.ts:23` | Admin, workspace admin | Studio |
| F28 | Agent API keys and bound integrations | `packages/builder/src/integrations.ts`, `apps/server/src/handlers/integration.ts` | Admin | Studio, API |
| F29 | Delegation, handoff, background subagents | `packages/agent/src/engine.ts:749-790` | Pro developer | Studio, engine |
| F30 | Agent memory and shared memory review | `packages/builder/src/memory-api.ts`, `packages/contracts/src/memory.ts:105-121` | Builder | Studio |
| F31 | Model routing, fallbacks, provider switch | `packages/builder/src/routing.ts`, `packages/builder/src/provider-switch.ts` | Pro developer | Studio |
| F32 | Manifest import/export and CLI | `packages/builder/src/manifest-export.ts`, `packages/builder/src/manifest-import.ts`, `apps/cli/src/cli.ts` | Pro developer | Studio, CLI |
| F33 | MCP serving (on by default) and A2A (off by default) | `apps/server/src/mcp/server.ts`, `apps/server/src/a2a/server.ts`, `packages/contracts/src/settings.ts:187-207` | Pro developer | API |

### Studio: operate and administer

| ID | Feature | Exact paths | Persona | Surface today |
|---|---|---|---|---|
| F34 | Runs: investigation and per-run audit | `apps/studio/app/(workspace)/audit/runs/page.tsx`, `packages/builder/src/run-audit.ts` | Builder, admin | Studio › Operate |
| F35 | Reviews queue (**toolboxes only**) | `apps/studio/app/(workspace)/reviews/_lib/queue.ts:1-2`, `apps/server/src/auth/policy.ts:273` | Admin | Studio › Operate |
| F36 | Usage by user, agent or model | `packages/contracts/src/usage.ts:9`, `apps/studio/app/(workspace)/usage/page.tsx` | Builder, admin | Studio › Operate |
| F37 | Users: invite, role, disable, delete, reset | `apps/server/src/handlers/user.ts:128-255`, `apps/studio/app/(workspace)/users/page.tsx` | Admin | Studio › Govern |
| F38 | Service accounts and run-as grants | `apps/server/src/handlers/user.ts:256-300` | Admin | Studio, API |
| F39 | Workspaces, members, teams | `packages/builder/src/workspaces.ts`, `packages/contracts/src/workspace.ts:103-133` | Admin, workspace admin | Studio › Govern |
| F40 | Sign-in: password, OIDC, GitHub, TOTP, passkeys | `apps/server/src/auth/oidc.ts`, `apps/server/src/auth/github.ts`, `apps/server/src/auth/webauthn.ts`, `apps/server/src/auth/totp.ts` | Everyone, admin | Both; set in Studio |
| F41 | Model providers and profiles | `packages/builder/src/providers.ts`, `packages/contracts/src/provider.ts` | Admin | Studio › Govern |
| F42 | Permission ceiling | `packages/builder/src/policy-ceiling.ts`, `packages/agent/src/permission/policy.ts:97-99` | Admin | Studio › Govern |
| F43 | Platform guardrails, including personal-data detection | `packages/contracts/src/guardrail.ts:59-78`, `packages/agent/src/guardrail.ts:141-229` | Admin | Studio › Govern |
| F44 | Cost quotas per user and per agent; run limits | `packages/contracts/src/settings.ts:51-78`, `packages/agent/src/loop.ts:1879-1880` | Admin | Settings/API |
| F45 | Audit: tool calls, sign-ins, configuration | `packages/builder/src/audit.ts:54-188`, `packages/contracts/src/audit.ts:51-192` | Admin | Studio › Settings tabs |
| F46 | Platform settings | `packages/contracts/src/settings.ts`, `apps/studio/app/(workspace)/settings/page.tsx` | Admin | Studio › Govern |
| F47 | Workspace secrets | `apps/studio/app/(workspace)/workspace-secrets/page.tsx` | Workspace admin | Studio › Govern |
| F48 | Connections: personal and shared | `packages/contracts/src/connection.ts:9-11`, `packages/builder/src/connections.ts:546-626` | Employee, admin | Both |
| F49 | Retention for artifacts, memory, sampled scores | `packages/builder/src/artifacts.ts:117-123`, `packages/builder/src/memory-extraction.ts:509-516`, `packages/builder/src/sampling.ts:71-73` | Admin | Settings/API |
| F50 | Outbound webhooks for publishes and label moves | `packages/contracts/src/webhook.ts:12-19` | Admin | Settings/API |
| F51 | One generic messaging channel | `packages/contracts/src/channel.ts:7-60`, `packages/builder/src/channels.ts` | Admin sets up, employee uses | API |
| F52 | Own account: security, secrets, sessions, tokens | `apps/studio/app/_lib/areas.ts:27-33` | Everyone | Studio account menu |
| F53 | Telemetry export; secret keyring rotation | `apps/server/src/telemetry.ts`, `apps/server/src/handlers/keyring.ts` | Operator | Environment/API |
| F54 | Landing site | `apps/landing/app` | Prospect | Separate site |

## 3. How the parts that matter behave today

### Identity and ownership

- **An agent has no owner, purpose, risk level or status.** The stored definition has a name, description and
  configuration only (`packages/contracts/src/agent-spec.ts:243-299`). The nearest thing is a flat maintainer list with
  no primary (`packages/builder/src/agent-definitions.ts:363-374`).
- **Runs belong to a person.** `userID` is the caller or the trigger's run-as account
  (`packages/builder/src/admission.ts:207`), and a delegated run inherits its parent's
  (`packages/contracts/src/run.ts:332-336`).
- **Credentials are personal or shared, never the agent's own** (`packages/contracts/src/connection.ts:9-11`). A tool
  uses the shared connection unless its auth mode says otherwise (`packages/builder/src/connections.ts:557-560`).
- **Service accounts exist** and cannot sign in (`apps/server/src/handlers/user.ts:256-275`). They are a ready base for
  agent identity. Creating one writes no audit record in that handler.
- **No per-agent visibility.** "Agents are org-wide here" (`packages/builder/src/access.ts:63-69`). Workspaces add
  isolation, but only when `workspaces.enforce` is on, and it is off by default (`packages/contracts/src/settings.ts:397`).
- **Deleting a user leaves agents behind.** The handler purges secrets, memory and memberships
  (`apps/server/src/handlers/user.ts:211-216`), and membership removal does not touch agent maintainers
  (`packages/builder/src/workspaces.ts:580-586`).

### Release and separation of duties

- **Self-approval is blocked except for admins** in three places: `packages/builder/src/agent-changes.ts:343-344`,
  `packages/builder/src/toolboxes.ts:2391`, `packages/builder/src/registry-items.ts:771`.
- **A fourth route has no such check.** The older toolbox review requires an admin but never compares them with the
  author (`packages/builder/src/toolboxes.ts:2132-2178`, `packages/builder/src/toolboxes.ts:3035-3043`), so an admin can
  approve their own toolbox.
- **Labels are not a gate at run time.** A run may name any label or exact version, and admission passes it on without
  asking whether that version was approved (`packages/builder/src/admission.ts:156-169`). Publishing always moves
  `latest` (`packages/builder/src/agent-releases.ts:141-142`).
- **Versions published before releases existed** still follow live labels (`README.md:730-731`), so what they run can
  change after publishing.
- **The change-request path is optional.** Any maintainer can publish directly
  (`packages/builder/src/agent-releases.ts:226-256`), and `autoPromote`, on by default
  (`packages/contracts/src/settings.ts:171`), then moves `production` unless a release policy guards it
  (`packages/builder/src/agent-releases.ts:184-195`).
- **Release policies are opt-in**, and with no reviewers listed any maintainer may promote
  (`packages/contracts/src/agent-release.ts:14-35`).
- **A version made from an approved change records the approver as its author**
  (`packages/builder/src/agent-changes.ts:410-416`), so the version row alone cannot prove who wrote it.

### Approvals

- Pending requests are stored and survive restarts (`packages/agent/src/wait.ts`). `GET /api/waits` already lists them
  across runs (`apps/server/src/handlers/wait.ts:39-43`), but Chat's allowlist holds only `wait.get`
  (`apps/chat/lib/api-access.ts:77`).
- Only the run's user or an admin may answer (`packages/agent/src/engine.ts:2465-2468`). For a run under a service
  account, that leaves admins only.
- A request expires after 600 seconds by default, and unattended runs reject at once
  (`packages/contracts/src/settings.ts:279-289`, `packages/agent/src/permission.ts:273-275`).
- Changing a call before approving works in the API and in the shared component, but Chat renders the `simple` form,
  which hides the edit control, the feedback field and "always" (`packages/ui/src/components/run-approval.tsx:132-189`,
  `packages/ui/src/components/run-approval.tsx:219-262`, `apps/chat/modules/agent/components/run-approvals.tsx:39`).

### Evidence and retention

- **Users can delete audit evidence.** Deleting a conversation hard-deletes its runs
  (`packages/agent/src/store/postgres.ts:531-541`), and events, writes and waits cascade
  (`packages/agent/src/store/postgres.ts:55-170`).
- **Deleting an agent deletes its history.** `DELETE FROM agent` (`packages/builder/src/agent-store/postgres.ts:513-515`)
  cascades to versions, change requests, movements, policies and reports
  (`packages/builder/src/agent-store/postgres.ts:29-38`, `packages/builder/src/agent-store/postgres.ts:290-337`). Its
  test cases are removed too (`packages/builder/src/agent-definitions.ts:281-308`).
- **Publishing, promoting, approving, changing maintainers and saving a draft write no configuration-audit record.** The
  type list has no such entries (`packages/contracts/src/audit.ts:147-176`).
- **Audit reads do not scale and are pull-only.** Sign-in and configuration exports load every record and filter in
  memory (`packages/builder/src/audit.ts:62-70`, `packages/builder/src/audit.ts:99-107`). The tool-call export reads the
  events of up to 10,000 runs (`packages/builder/src/audit.ts:13`, `packages/builder/src/audit.ts:135-167`).
- No retention setting exists for conversations, runs or audit, and a search found no legal hold.

### Navigation

Studio's sidebar mixes building with administration: a "Govern" group holds Users, Models, Limits and Settings
(`apps/studio/app/(workspace)/_components/shell-nav.ts:80-101`). Members, Teams and workspace secrets appear only for
workspace admins when isolation is on (`apps/studio/app/(workspace)/_components/shell-nav.ts:112-137`). Audit sits as
tabs under Settings (`apps/studio/app/_lib/areas.ts:21-26`).

## 4. Where the report's baseline and the code differ

The report wins on direction. These are corrections of fact about the code, repeated in
[07-open-questions.md](07-open-questions.md).

| Report says | Code says | Effect on the plan |
|---|---|---|
| §6c: no detection of personal or customer data found | An opt-in guardrail detects email, phone, card, IBAN, US SSN and UK National Insurance numbers (`packages/contracts/src/guardrail.ts:59-78`) | The DLP work is a policy, defaults and coverage, not a new engine |
| §6c: authors blocked from approving, admins exempt | True, but direct publishing needs no approver at all | Separation of duties must cover publish and promote, not only the exemption |
| §6a: "change this" missing | The API and shared component support it; Chat hides it | Small UI job |
| §6c: Reviews queue exists | It lists toolbox reviews only | The agent queue is new; toolbox reviews join it |
| §6a: triggers exist only in Studio | True, and creating them needs an admin (`apps/server/src/auth/policy.ts:199`) | Personal schedules need a narrower right |
| §6b: draft suggestion and full editor exist | True, but suggesting, creating and writing test cases are admin-only by default (`apps/server/src/auth/policy.ts:150-152`, `apps/server/src/auth/policy.ts:189-194`) | Citizen builders have no working path today. Workspace roles open suggesting and creating, but not test cases (`apps/server/src/auth/policy.ts:384-409`) |
