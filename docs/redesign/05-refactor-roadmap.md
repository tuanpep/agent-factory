# 05 · Refactor roadmap

Small steps, each shippable alone and checkable. The order follows §6e: the agent record first, then the Admin Console,
regulated controls, Chat for employees, personal agents, and the hire flow. `§` means the report; gap IDs (A1, C4…) are
from [02-gap-analysis.md](02-gap-analysis.md).

## Ground rules

- **Migrations only add.** Each schema change is a new step at the end of the store's `STEPS`, never an edit to a shipped
  one (`AGENTS.md`, "Testing"). Dropping or tightening columns waits one release.
- **Observe, then enforce.** New refusals first run in *observe* mode: they record what they would have blocked. Existing
  installs switch to *enforce* when Admin is ready; new installs start enforced. This one setting,
  `governance.mode`, is built in step 1.1 and removed after Phase 4.
- **Every step ends with** `bun run check` and `bun run test`, contract tests against memory and PostgreSQL, and a
  rehearsal of its migration on a copy of real data.
- **A new API route** needs an entry in `apps/server/src/auth/policy.ts`, and in `apps/chat/lib/api-access.ts` if Chat
  calls it.
- **Paths marked "new" do not exist yet.** The same holds for `agent-records.ts`, `approvals.ts`, `inbox.ts`, `governance.ts`,
  `retention.ts` and `evidence-pack.ts` wherever they appear, and folders `scim/`, `directory/`, `personal-agents/` and
  `team/`.
- **Effort.** Phases 1–4 add up to about **37–75 developer-weeks**: S up to 3 days, M 1–2 weeks, L 3–6 weeks. It is a
  rough sum by one reader, before testing with a customer, and not a calendar time. Agree it with the people who will
  build.
- **Tracking.** Steps are tracked in Linear, in the "Company-controlled agents" project with one milestone per phase
  (`AGENTS.md`). Each issue names its step. This file stays the design, not the task list.

```mermaid
flowchart LR
    p1[Phase 1: accountable agent record] --> p2[Phase 2: Admin Console]
    p2 --> p3[Phase 3: regulated controls]
    p3 --> p4[Phase 4: Chat for employees]
    p4 --> gate{{First controlled release}}
    gate --> p5[Phase 5: personal agents, pilot]
    p5 --> p6[Phase 6: hire, probation, team lead view]
    p6 --> p7[Phase 7: later]
```

---

## Phase 1 · Accountable agent record (start here)

**Goal:** every agent has an owner, a purpose, a status and an identity, and no ordinary action can erase what it did.
**Report:** §5.3, §6c, §6e step 1. **Closes:** A1, A2, A6, S7; base for A7, X6, X8.

Steps 1.1 and 1.3 can start next week. Neither needs an open question answered. Step 1.6 was built before Q3 was answered (07, ADR 009).

| Step | Goal | Affected modules | Data migration | Risk | How to verify | Unblocks |
|---|---|---|---|---|---|---|
| **1.1** Store the record (M) | One `agent_record` per agent, readable through the API. Also adds the `governance.mode` setting that later steps read. No behavior change | New `packages/contracts/src/agent-record.ts`, `packages/builder/src/agent-records.ts` and stores; `packages/contracts/src/api/agent.ts`, `packages/contracts/src/settings.ts`, `packages/builder/src/builder.ts`, `apps/server/src/handlers/agent.ts`, `apps/server/src/auth/policy.ts` | New table. Backfill per 03 §5; owners marked unconfirmed | **Low.** Read-only | Contract suite on both stores. Every existing agent has a record. Agent version hashes are identical before and after | All |
| **1.2** Set owner, backup, purpose (S) | Edit in Studio; a new shared agent needs both owner and purpose | `apps/studio/app/(workspace)/agents/_components/agent-editor-page.tsx`, `apps/studio/app/(workspace)/agents/_components/agents-list-page.tsx`, `packages/builder/src/agent-definitions.ts:376-470` | None | **Low–medium.** API and CLI creation would fail without the fields | Creating without an owner through API and CLI defaults to the caller in observe mode and is refused in enforce mode | 2.2, 4.3 |
| **1.3** Record releases, retire agents (M) | Removing an agent retires it. Publish, promote, approve, draft save and owner changes are audited | `packages/builder/src/agent-store/postgres.ts:513-515`, `packages/builder/src/agent-definitions.ts:281-308`, `packages/contracts/src/audit.ts:147-176`, `packages/builder/src/agent-releases.ts`, `packages/builder/src/agent-changes.ts` | New `retired_at` column. The unique name index (`packages/builder/src/agent-store/postgres.ts:24`) must ignore retired agents | **Medium.** Removing an agent changes meaning, so the dialog must say what is kept | Remove an agent: it can no longer run, its name can be reused, and versions and approvals are still readable by Admin | 2.5, 3.4, 3.7 |
| **1.4** Pause, suspend, shut down (M) | One control per agent that also stops running work | `packages/builder/src/admission.ts:41-57`, `packages/builder/src/run-host.ts:51-71`, `packages/agent/src/loop.ts:935-937`, `packages/builder/src/triggers.ts`, `apps/server/src/mcp/server.ts`, `apps/server/src/a2a/server.ts` | None; uses 1.1 | **Medium.** A missed entry point is a hole. Several server processes must see the change | One test per start route: Chat, API, AG-UI, cron, webhook, key, channel, MCP, A2A, delegation, and recovery after restart. Suspend mid-run: no further tool or model call | Safe launch |
| **1.5** Agent identity and credentials (L) | A shared agent can have its own principal and its own connections | `packages/contracts/src/auth.ts:33-66`, `packages/contracts/src/connection.ts:9-56`, `packages/contracts/src/run.ts:317-369`, `packages/builder/src/connections.ts:490-626`, `packages/builder/src/triggers.ts:61-73`, `packages/builder/src/admission.ts:207` | Account kind, connection scope `agent`, run `principal_id` (empty for old runs) | **High.** It changes who a call acts as. Opt-in per agent; existing agents stay on `user` | A call uses only its agent's credential, never another's or a person's. Suspending the agent stops the credential. Runs name both user and principal | 3.4, 4.2 |
| **1.6** Keep run facts (M) | Deleting a chat keeps a content-free fact for each run. **Needs Q3:** may a record that names a person survive their erasure request? | `packages/agent/src/store/postgres.ts:531-541`, `packages/agent/src/engine.ts:2452-2462`, `packages/contracts/src/run-audit.ts` | New `run_fact` table with a revision; backfilled in batches for finished runs | **Medium.** "Delete" changes meaning, so the dialog must say what is kept | Delete a chat: content is gone, the fact remains and holds no text. Settle an uncertain write after the run ended: the fact and the audit both show it. Delete the chat first: the fact stays "unknown" | 2.2, 2.5, 3.1, 3.7 |

**Done when** Admin can list every agent with its owner and status through the API, suspend one within seconds, and prove
what a deleted agent did.

---

## Phase 2 · Admin Console

**Goal:** one place for the small IT team, with one queue. **Report:** §1 point 4, §6c, §6e step 2, §6f.
**Closes:** A3, A4, A7, A9, A10, X7.

| Step | Goal | Affected modules | Data migration | Risk | How to verify | Unblocks |
|---|---|---|---|---|---|---|
| **2.1** Admin area (M) | Move Users, Members, Teams, Models, Limits, Settings, company secrets and audit to `/admin`. Studio keeps building | `apps/studio/app/(workspace)/_components/shell-nav.ts:46-140`, `apps/studio/app/_lib/areas.ts:7-34`, new `apps/studio/app/(admin)/admin/` | None. Old addresses redirect | **Low–medium.** Bookmarks, tests and docs. This changes an approved navigation, see 07 C2 | Every old address lands on its new page. A builder sees no Admin entry and gets a refusal at the address. Vietnamese and English checked | 2.2–3.6 |
| **2.2** Agent registry (M) | List all agents with owner, state, tier, last use, exposure and unconfirmed owners | New `apps/studio/app/(admin)/admin/agents/`, `packages/builder/src/agent-records.ts` | `last_used_at` from run facts | **Low** | Counts match the agent table. Filters: no owner, disabled owner, unused for 90 days. MCP and A2A can be switched off per agent | 6.10 |
| **2.3** One approval queue (L) | Agent releases, toolbox reviews and library changes in one list. Adds the `approver` duty, which an admin gives to a person | New `packages/builder/src/approvals.ts`; adapters over `packages/builder/src/agent-changes.ts`, `packages/builder/src/toolbox-changes.ts`, `packages/builder/src/registry-items.ts:771`; `packages/contracts/src/auth.ts:33-45`, `packages/builder/src/identity-store/postgres.ts`, `apps/server/src/auth/policy.ts`; `apps/studio/app/(workspace)/reviews/` | New approval table and `approver` column, given to today's admins at first. Open reviews are read in place, not copied | **Medium.** Two decision routes exist for a while | Every open review appears once. Deciding in the queue and through the old route gives the same result. An approver who is not an admin can decide, and can do nothing else in Admin | 3.4, 4.3, 5.2 |
| **2.4** SCIM (L) | The directory creates, updates and disables users, and maps groups to teams. When a person is disabled, here or by hand, each shared agent they own goes to its backup owner, or is paused if there is none | New `apps/server/src/scim/`, `packages/builder/src/identity-store/postgres.ts`, `packages/builder/src/workspaces.ts`, `packages/builder/src/agent-records.ts`, `apps/server/src/handlers/user.ts:128-255` | `external_id`, `managed_by`, group link, token table | **High.** A bad sync could lock people out. Never disable the last admin; dry run first | Conformance checks against two common identity providers. Disabling a person ends sessions, stops their personal work and moves or pauses the shared agents they own, within one sync. Admin sees each move and confirms the new owner | First customer |
| **2.5** Audit stream and export (L) | One searchable stream; pull and push export | `packages/builder/src/audit.ts:54-188`, `packages/builder/src/audit-store/postgres.ts:10-31`, `packages/contracts/src/audit.ts`, `packages/builder/src/webhooks.ts` | New columns and indexes; delivery outbox | **Medium.** Volume. Filters move into SQL first | Search 1 million events within an agreed time. Stop the receiver for an hour: nothing is lost and repeats carry the same number | 3.1, 3.7 |

**Done when** an administrator does all of §6c's identity, registry and approval work without opening a builder page.

---

## Phase 3 · Regulated controls

**Goal:** the first customer's security team can say yes. **Report:** §6c, §6e step 3, §6g.
**Closes:** A5, A8, A11, A12, A13, A14, A15, S2, S5.

| Step | Goal | Affected modules | Data migration | Risk | How to verify | Unblocks |
|---|---|---|---|---|---|---|
| **3.1** Retention and legal hold (L) | One policy page for chats, runs, files, memory, tests, audit. A hold beats deletion. Shared-agent memory is off until set | New `packages/builder/src/retention.ts`; `packages/builder/src/artifacts.ts:117-123`, `packages/builder/src/memory-extraction.ts:509-516`, `packages/builder/src/sampling.ts:71-73`, `packages/agent/src/store/postgres.ts:531-541`, `packages/contracts/src/memory.ts:117-121`, `apps/server/src/main.ts:198-199` | Policy and hold tables; existing settings copied in | **High. It deletes data.** Never switch on by migration. Show a count first, then require confirmation | Preview equals what is deleted. Held items survive both the policy and the user's delete. PostgreSQL and object storage agree. Restore a backup: later deletions are applied again before users return | Real data |
| **3.2** Processing locations (M) | Every processor and every other exit has a location and an approval. Builders see approved ones only | `packages/contracts/src/provider.ts`, `packages/contracts/src/provider-switch.ts:57-62`, `packages/builder/src/providers.ts`, `packages/builder/src/provider-switch.ts`, `packages/builder/src/toolboxes.ts`, `packages/builder/src/channels.ts`, `packages/builder/src/webhooks.ts` | Existing providers and exits become "location not stated", still usable in observe mode | **Medium.** Side channels: embedding, reranking, OCR, judges, memory extraction, telemetry content, tool calls, Slack or Teams, webhooks, audit push | List every outbound call type and test each against an unapproved location | EU and local-model buyers |
| **3.3** Sensitive data (M) | A default policy at input, tool result, output, memory and upload | `packages/contracts/src/guardrail.ts:59-78`, `packages/agent/src/guardrail.ts:141-229`, `packages/contracts/src/settings.ts:148-151`, `packages/builder/src/knowledge-files.ts` | A new platform guardrail, observe first | **Medium.** False matches break work. National ID formats cover the US and UK only | Labelled test set for the customer's country; report hits, misses and false matches. No matched value reaches the logs | 5.2 |
| **3.4** Separation of duties (L) | Nobody who built or changed an agent or toolbox can approve it, admins included. Except for maintainers testing, a shared agent runs only an approved version, whichever label or version was asked for | `packages/builder/src/agent-releases.ts:137-195`, `packages/builder/src/agent-releases.ts:226-339`, `packages/builder/src/agent-changes.ts:343-344`, `packages/builder/src/agent-changes.ts:410-416`, `packages/builder/src/toolboxes.ts:2132-2178`, `packages/builder/src/toolboxes.ts:2391`, `packages/builder/src/registry-items.ts:771`, `packages/builder/src/admission.ts:156-169`, `packages/builder/src/run-host.ts:51-71` | Contributors per version, from draft saves recorded since 1.3. Older versions are marked "contributors incomplete". Live versions are marked "approved before governance" for Admin to confirm. Versions with no frozen release must be republished | **High.** An install with one admin cannot release (07 Q9), and unconfirmed versions would stop. Observe mode lists both first | Try all four review routes as the author, as an admin author and as an admin who edited a draft: all refused and recorded. Ask for an unapproved version by `latest`, by number, in an old chat, by key, by MCP and as a child agent: all refused. Rollback to an already approved version stays quick | First release |
| **3.5** Risk tiers (M) | Three tiers. At launch no write runs without a person | New `packages/builder/src/governance.ts`; `packages/builder/src/policy-ceiling.ts`, `packages/agent/src/permission/policy.ts:97-99`, `packages/agent/src/permission.ts:286-303` | Tier proposed from the tools an agent uses. Saved "always" rules kept but ignored for writes | **High for existing users.** Agents with an explicit "allow" on writes will start asking | Observe report lists each agent that would change. A write asks despite platform, agent, saved and run-wide "always" rules | 4.2, 6.3 |
| **3.6** Spend in one place (M) | Limits for company, team, person and agent on one page; usage by team | `packages/contracts/src/settings.ts:51-65`, `packages/agent/src/loop.ts:1879-1900`, `packages/contracts/src/usage.ts:9`, `packages/builder/src/platform-settings.ts` | Quotas become default budgets | **Medium.** A person in two teams needs one paying team | Limits stop work between steps. Old and new totals agree for the same period | 6.4, pricing |
| **3.7** Evidence pack (M) | One export per version: who built, who approved, tests, model, location, data, changes, owner | New `packages/builder/src/evidence-pack.ts`; reads `packages/contracts/src/release.ts:87-113`, `packages/contracts/src/agent-release.ts:82-109` | None. Old versions show "not recorded" where facts are missing | **Low** | A reviewer answers the questions in §6g from the pack alone. The same version gives the same content twice | Sales, audits |

**Done when** a security reviewer can follow one agent from request to action to export without asking the vendor.

---

## Phase 4 · Chat for employees → first controlled release

**Goal:** employees use a few approved agents and handle their work from one Inbox. **Report:** §6a, §6e step 4, §6g.
**Closes:** C1, C2, C4, C5, C6, C8, C9, S1, S4, S8, X6. C7 and S3 need no work.

| Step | Goal | Affected modules | Data migration | Risk | How to verify | Unblocks |
|---|---|---|---|---|---|---|
| **4.1** Who may use an agent (M) | Grants to everyone, a team or a person | `packages/builder/src/agent-records.ts`, `packages/builder/src/admission.ts:41-57`, `packages/builder/src/access.ts:63-69`, agent lists in Chat, MCP and A2A | One "everyone" grant per existing agent | **Medium.** A list that leaks names is still a leak | An agent without a grant is absent from lists and search, and refused in every start route. Existing users lose nothing | 4.3, 5.1 |
| **4.2** Inbox and "Change this" (L) | Approvals, questions and results in one place, answered by the right person | New `packages/builder/src/inbox.ts`; `packages/agent/src/engine.ts:2465-2483`, `packages/builder/src/run-host.ts:65-69`, `packages/contracts/src/wait.ts:36-60`, `packages/contracts/src/settings.ts:279-289`, `apps/chat/lib/api-access.ts`, `packages/ui/src/components/run-approval.tsx:132-262` | Inbox table; open waits copied in | **High.** Wider answering rights. The engine and `authorizeCall` must agree on who may approve | Answer in thread and in Inbox at once: one decision. An unattended run waits, survives a restart and continues. A former owner cannot answer. Waiting runs do not use up run places | 5.3, 6.1 |
| **4.3** Directory, profile card, Request access (M) | Find approved agents, see who is responsible, ask for access | New `apps/chat/modules/directory/`; `apps/chat/modules/agent/components/agent-picker.tsx` | None | **Low** | A person without access can request it, the request reaches the queue, and access works after approval. The card shows owner, purpose, "my access" or "agent access", last review | 6.2 |
| **4.4** Company assistant (S) | Chat opens on one assistant. Plain wording for progress, trace and memory controls | `apps/chat/modules/agent/components/agent-console.tsx:97`, `packages/contracts/src/settings.ts:107` | None | **Low** | First message works with no choice made. Pinned agents still work | 6.6 |
| **4.5** Studio for the central team (L) | Builders, not only admins, can suggest, create and test; refine by conversation; "why this tool?" | `apps/server/src/auth/policy.ts:149-196`, `packages/builder/src/agent-suggestion.ts`, `apps/studio/app/(workspace)/agents/_components/tests-panel.tsx`, `apps/studio/app/(workspace)/audit/_components/run-audit.tsx` | None | **Medium.** Wider creation rights: only after 3.4 and 3.5 | A non-admin builder goes from description to submitted release. A suggestion can never name a tool its author cannot use | 5.2 |

**Release gate.** §6g's controlled first release needs all of Phases 1–4, plus: an owner confirmed on every shared agent,
governance in enforce mode, retention chosen, and at least two people able to approve.

---

## Phase 5 · Personal agents, as a controlled pilot

**Goal:** employees make their own agents safely, and good ones grow up. **Report:** §6a, §6d, §6e step 5, §7.
**Closes:** C3, C10, X1, X4.

| Step | Goal | Affected modules | Data migration | Risk | How to verify | Unblocks |
|---|---|---|---|---|---|---|
| **5.1** Create by describing (L) | Off by default, switched on per group, read-only, own access, in the registry at once | `packages/builder/src/agent-suggestion.ts`, `packages/builder/src/agent-records.ts`, `packages/builder/src/agent-definitions.ts:403-405`, new `apps/chat/modules/personal-agents/` | Agent names are unique install-wide today; personal ones need uniqueness per owner | **Medium.** Sprawl. Cap per person and expire unused | Someone outside the group sees nothing. A personal agent cannot write, use a shared credential or be run by others | 5.2 |
| **5.2** Promote on one record (L) | §7 opportunity 2, as 04 §7 | `packages/builder/src/approvals.ts`, `packages/builder/src/agent-records.ts`, `packages/builder/src/agent-freeze.ts`, Studio agent pages | None | **High.** A missed strip leaks personal data | Seed an agent with secrets, private files, memory and names: none reach the shared version, its history or its tests. ID and audit are unbroken. Rejection leaves the personal agent working | 6.2 |
| **5.3** Personal schedules (M) | Daily and weekly tasks from Chat, results in the Inbox | `packages/builder/src/triggers.ts:91-93`, `packages/contracts/src/trigger.ts`, `apps/chat/lib/api-access.ts` | Time zone on schedules; they are UTC today | **Medium.** Cost, and work for people who left | Runs with the creator's access only, stops when they are disabled, counts against their budget | – |
| **5.4** Feedback to test case (M) | A rated chat becomes a draft test | `apps/chat/modules/agent/components/run-actions.tsx:114-155`, `packages/builder/src/case-drafts.ts`, `packages/builder/src/agent-tests.ts` | None | **Medium.** Privacy. The employee must agree and see the cleaned text | Nothing is shared without consent; the draft runs in Studio | 6.3 |

---

## Phase 6 · Hire, probation and supervision

**Goal:** a team lead can ask for an agent, supervise it and see whether it helps. **Report:** §5.3, §6e step 6, §6f.
The team lead view goes first (§6f).

| Step | Goal | Affected modules | Data migration | Risk | Verify | Closes |
|---|---|---|---|---|---|---|
| **6.1** Team lead view (L) | Agents, exceptions and KPIs for my team, in Chat | `packages/builder/src/inbox.ts`, team role in `packages/contracts/src/workspace.ts:103`, new `apps/chat/modules/team/` | KPI tables | Medium: must not expose colleagues' chats | A lead sees counts and exceptions, never another person's conversation | C11 |
| **6.2** Hire flow and job description (L) | Request in Chat as an approval item, approve in Admin, which creates the agent record, configure in Studio; the description generates the permission set | `packages/builder/src/approvals.ts`, `packages/builder/src/governance.ts`, Studio agent pages | Job description table | Medium | Generated permissions never exceed tier or ceiling | X2, S6 |
| **6.3** Probation and earned autonomy (L) | One reversible action at a time moves from ask to allow, on evidence | `packages/builder/src/release-gate.ts`, `packages/builder/src/governance.ts` | Autonomy grants | **High.** First unconfirmed writes | Too little history means no upgrade. One reversal above the limit takes the right back | X3 |
| **6.4** Forecast, test budget, outcomes (L) | Cost estimate before release; portfolio view of adoption, quality and value | `packages/contracts/src/agent-release.ts`, `packages/contracts/src/usage.ts` | Test budget scope | Medium | Forecast compared with real cost for each release | S11, A16 |
| **6.5** Shared projects (L) | People and agents in one space | `packages/builder/src/access.ts:58-61`, session store | Project and member tables | **High.** Sessions belong to one person today | Access tests for every read route | C12 |
| **6.6** Routing and delegation UI (M) | The assistant hands work to the right agent; builders see delegation clearly | `packages/agent/src/engine.ts:749-790` | None | Medium | Never routes to an agent the person cannot use | C13, S9 |
| **6.7** Slack and Teams (L) | A relay for each on the existing protocol | `packages/builder/src/channels.ts`, new relay app | None | Medium | Unmapped people get nothing; approvals keep their rules | C14 |
| **6.8** Department templates (M) | Internal templates a builder starts from | `packages/builder/src/manifest-import.ts`, `docs/proposals/marketplace.md` | Listing tables | Medium: see 07 C1 | A template carries no credentials | S10 |
| **6.9** Memory policy (M) | Personal in Chat, agent in Studio, rules in Admin | `packages/builder/src/memory-policy.ts` | None | Low | Admin rule wins over both | X5 |
| **6.10** Offboarding (M) | Planned hand-over with reassigned work, revoked access and a kept record. The automatic minimum for leavers is in 2.4 | `packages/builder/src/agent-records.ts`, `apps/server/src/handlers/user.ts:192-228` | None | Medium | No agent is ever left without a living owner for longer than the set time | X8 |

## Phase 7 · Later

Not designed further until customers ask (§6b, §6c, §6a).

| Step | What | Closes |
|---|---|---|
| **7.1** | Read-only workflow view for fixed processes | S12 |
| **7.2** | Opt-in proactive suggestions, read-only first | C15 |
| **7.3** | Discovery of agents built elsewhere | A17 |

## What could break current users or data

| Step | What changes for them | Protection |
|---|---|---|
| 1.3, 1.6 | "Delete" retires an agent, and keeps a content-free fact for each run | Say so in the dialog and release notes |
| 1.5, 3.5 | Agents may act as themselves; writes start asking | Opt-in; observe report before enforcing |
| 3.1 | Old content is really deleted | Off until an admin confirms a preview |
| 3.4 | Admins can no longer approve their own work; callers using `latest` or an unapproved version are refused | Observe first; confirm live versions, republish old ones and name two approvers before enforcing |
| 2.1 | Addresses move | Permanent redirects |
| 2.4 | Directory sync can disable people, which moves or pauses their agents | Dry run lists people and agents affected; last admin protected |
| 4.1 | Agent lists become filtered | Existing agents stay open to everyone |
