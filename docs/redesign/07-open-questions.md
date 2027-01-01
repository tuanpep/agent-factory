# 07 · Open questions, conflicts and decisions

What the report leaves open, where it and the code or approved documents disagree, and what must be decided by when.
`§` means the report. A **default** is what the plan assumes until you answer.

## 1. Decisions needed

Ruled on 1 January 2027 (AGE-124): the defaults for Q5–Q7, Q9, Q10 and C3–C6 stand.

Nothing here blocks steps 1.1–1.5. **Q3 is still open; step 1.6 was built ahead of it** (ADR 009).

| # | Question | Why it matters | Default until answered | Needed before |
|---|---|---|---|---|
| **Q1** | Which **sector and country** is the first customer in? | Sets retention, hold, residency and personal-data rules | No periods preset; Admin must choose | 3.1, 3.2, 3.3 |
| **Q2** | Does this customer have a security or AI team, or **one IT team** for everything? | Decides who can approve, and how simple Admin must be | One small IT team (§6f) | 2.3 |
| **Q3** | May evidence that names a person survive their **erasure request**? | ADR 009 keeps it. This needs legal advice | Unanswered. Step 1.6 was built on the owner's instruction, assuming facts with user IDs only may be kept (ADR 009) | 1.6 |
| **Q4** | Which **first job** proves the value, and for whom? | §"Open questions" 5; also open in `docs/profile/open-questions.md:7-8` | None | Phase 4 |
| **Q5** | Are you **committed to model neutrality**? | The report recommends yes | Yes (ADR 007) | 3.2 |
| **Q6** | Will customers bring **their own model keys**? | Changes price, support and cost reports | Yes when self-hosted | 3.6 |
| **Q7** | Will **most customers self-host**? | Affects release pace and usage billing | Yes | 3.6 |
| **Q8** | Who **buys**: CIO, HR or a business leader? | Decides which story leads: control or hiring | CIO | Launch |
| **Q9** | What happens in an install with **only one approver**? | Separation of duties would stop all releases | Refuse, and say a second approver is needed. No bypass | 3.4 |
| **Q10** | Should an **emergency release** by one person exist, with a later review? | Practical, but weakens "admins included" (§6g) | No. Suspend and rollback cover emergencies | 3.4 |
| **Q11** | Which identity provider does the customer use? | SCIM differs in practice | Test two common ones | 2.4 |
| **Q12** | Is Slack or Teams where the first customer lives? | §6f says to move it up if so | Stays Next | Phase 5 |

**Split-market questions**, with the report's lean, which the plan follows:

| Question | Followed here |
|---|---|
| Visual canvas? | Later, for fixed processes only (ADR 006) |
| "AI employee" label? | For the process, never the identity. Even less for regulated buyers |
| Share personal agents from Chat? | Small team only |
| Acts as user or itself? | User for personal; itself for shared background work (ADR 003) |
| Creation on by default? | Off; an admin turns it on per group |
| Governance included or paid? | Basic included, advanced paid. The line between them is **not decided** |

## 2. Conflicts between the report and what exists

The report wins in each case.

| # | Conflict | Resolution in this plan | You should |
|---|---|---|---|
| **C1** | `docs/proposals/marketplace.md` is approved to build. It shares agents as **copies** and opens agent creation to every contributor. The report wants one record on promotion (§1 point 3), creation off by default (§6g), and internal templates as Next (§6b) | Promotion never uses the marketplace. The proposal is reused, later and smaller, for internal templates (6.8) | Pause that build |
| **C2** | `docs/proposals/studio-redesign.md` is approved and keeps an Admin group **inside** Studio's menu | Keep its workbench design; replace the menu part with ADR 002 | Approve the amendment |
| **C3** | MCP serving is **on by default** (`packages/contracts/src/settings.ts:187-189`). §6d says Admin allows | New installs start off; existing ones keep their setting | Confirm |
| **C4** | `autoPromote` is **on by default** (`packages/contracts/src/settings.ts:171`), so publishing goes live | Ignored for shared agents once governance is enforced (3.4) | Confirm |
| **C5** | Agent memory is on per user and agent by default (`packages/contracts/src/memory.ts:117-121`). §6g wants it off for shared agents until retention is set | Off for new shared agents; existing ones keep it, with a warning | Decide whether existing agents switch off too |
| **C6** | "Always allow" is saved per person (`packages/contracts/src/permission.ts:119-131`). §6g wants a person every time | Ignored for writes at launch. Chat's prompt already hides "always", so builders and API users notice most | Confirm |

## 3. Tensions inside the report

These are not reasons to deviate. They need a ruling.

| # | Tension | How the plan reads it |
|---|---|---|
| **T1** | §5.4 wants an outcome KPI **before release**, but KPIs arrive with the job description, which §6f moves to Next | The MVP requires a written purpose. KPIs become required in 6.2 |
| **T2** | §6d puts offboarding in Next, but SCIM, an MVP item, removes people who own agents | The minimum moves into the MVP: a leaver's agents go to the backup owner, or are paused if there is none (2.4) |
| **T3** | §5.2 question 3 describes agents that write without a person, while §6g forbids that at launch | Question 3 stays in the test but matches nothing until 6.3 |
| **T4** | §6a makes "Request access" MVP, while the hire flow is Next | At launch people request access to an **existing** agent. Asking for a new one waits for 6.2 |
| **T5** | §5.2 allows a light team share in Chat, but MVP Chat has no personal agents | It arrives with Phase 5 |
| **T6** | The release approver must not have changed the agent, but small teams will have few such people | Q9 and Q10 |

## 4. Where I think the report is incomplete

I followed it, but these would change what you tell a buyer.

1. **Evidence can be deleted today.** The report does not mention it. It should come before legal hold (ADR 009, steps
   1.3 and 1.6).
2. **The separation gap is wider than stated.** Closing the admin exemption alone leaves direct publishing, an older toolbox review and runs that name `latest` or an exact version (01 §3, step 3.4).
3. **Personal-data detection does exist**, as an opt-in guardrail. Sales material should say "available, not yet default".
4. **The Reviews page covers toolboxes only.** The agent queue is new work, not a move.
5. **The MVP is large.** 32 of 52 features are MVP, and most of the L-sized ones carry the regulated controls. If time is short, cut
   breadth inside features (fewer agents, one identity provider), not the controls.

## 5. Existing features the report has no place for

| Feature | Suggestion | Reason |
|---|---|---|
| Interactive answers (OpenUI), F14 | **Keep, freeze** | Works; no report goal supports more investment now |
| Session task list, F13 | **Keep** | Small and useful |
| Landing site, F54 | **Keep** | Outside the product split. Its claims should follow the new wording |
| Weighted labels for gradual rollout, part of F24 | **Keep, limit** | For shared agents, both versions need approval first |
| Provider switching, part of F31 | **Keep** | Supports neutrality. Bound to approved locations |
| Agent marketplace proposal (not built) | **Defer and shrink** | See C1 |
| Custom telemetry content export, F53 | **Keep, govern** | It sends content outside, so it counts as a processing location |

None is recommended for removal.

## 6. Steps that risk current users or data

Most serious first. Protections are at the end of [05-refactor-roadmap.md](05-refactor-roadmap.md).

1. **3.1 Retention** permanently deletes content.
2. **1.5 Identity** changes whose access a call uses.
3. **3.5 Tiers** and **3.4 Separation of duties** can stop agents and releases that work today.
4. **2.4 SCIM** can disable people by mistake.
5. **4.2 Inbox** widens who may answer for a run.
6. **1.3 and 1.6 Evidence** change what "delete" means.

## 7. Not verified

- Nothing was run. All findings come from reading source at `5f61f73`.
- Load behavior at 1,000 employees. Workspace placements are held in memory
  (`packages/builder/src/workspaces.ts:147-197`) and audit exports read whole tables (01 §3); both need a test.
- Whether every internal model call passes one place where a location check could sit (step 3.2 begins with that list). Where a tool's or webhook's receiver stores data cannot be detected; an admin has to
  state it.
- How several server processes learn quickly that an agent was suspended (step 1.4).
- Effort sizes are estimates by one reader, not agreed with the people who will build.
- The report's market claims were not rechecked, as instructed.
