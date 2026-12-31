# 00 · Summary

**Yellow Duck already has the hard parts:** tested releases, a permission ceiling, several model providers and
self-hosting. **It lacks the accountable parts:** no agent has an owner, an identity or a status, and ordinary deletes can
erase the proof of what an agent did.

The plan evolves the code in seven phases. There is no rewrite, no third app and no canvas. Chat becomes the place to work
with agents, Studio the place to build them, and a new Admin Console the place to control them (§1, §5.2).

`§` refers to the report *Chat vs Studio: how to split an enterprise AI agent platform*, the source of truth here.

## Top 10 changes

| # | Change | Why | § | Step |
|---|---|---|---|---|
| 1 | Give every agent an **owner, backup, purpose, tier and status** | Every other control needs it | §5.3, §6c | 1.1–1.2 |
| 2 | **Keep evidence** when a chat or agent is deleted | Users can erase audit facts today | §5.3, §6c | 1.3, 1.6 |
| 3 | **Pause, suspend and shut down** any agent | Only single runs can be stopped now | §6c | 1.4 |
| 4 | Give shared agents their **own identity and credentials** | They borrow a person's or a shared one | §1, §6c | 1.5 |
| 5 | Open an **Admin Console** inside the Studio app, with one approval queue | Admin work is mixed into Studio | §1, §6e | 2.1–2.3 |
| 6 | Add **SCIM** and one **exportable audit stream** | Needed at 1,000 employees | §6c, §6f | 2.4–2.5 |
| 7 | Add **retention, legal hold, locations and sensitive-data rules** | A regulated buyer needs all four | §6g | 3.1–3.3 |
| 8 | Close **every** route by which a builder can approve their own agent | Direct publishing skips review today, and any published version can be run | §6g | 3.4 |
| 9 | Give Chat an **Inbox and an agent directory** | Approvals live only inside their thread | §1, §6a | 4.2–4.3 |
| 10 | Then let employees create agents and **promote the same record** | The signature flow, after the controls | §1, §7 | 5.1–5.2 |

## Start with Phase 1

**Phase 1, the accountable agent record, can start next week.** Two steps need no decision from you:

- **1.1** stores the record beside each agent and fills in what is known. Nothing changes for users.
- **1.3** retires agents instead of deleting them, and records publishing and approvals in the audit.

Step 1.6, keeping run facts after a chat is deleted, waits for the erasure question below.

It ends when an admin can list every agent with its owner, suspend one in seconds and prove what a removed agent did.

The first customer release comes after Phase 4: a small team builds a few approved agents, and employees use them (§6g).

## What the numbers say

- **54** existing features classified. None is removed.
- **52** report features mapped: 32 MVP, 17 Next, 3 Later.
- **37–75 developer-weeks** for Phases 1–4, a rough sum of step sizes, not a calendar time.
- The MVP is large. If time is short, launch fewer agents, not fewer controls.

## Decisions you need to make

| Decision | My recommendation | Needed before |
|---|---|---|
| May records that name a person outlive their erasure request? | Get legal advice; keep facts, with names maskable | Step 1.6 |
| Sector and country of the first customer | None; I need your answer | Phase 3 |
| Two approved designs conflict with the report: the agent marketplace and the Studio menu | Pause the first, amend the second | Phase 2 |
| What to do when only one person can approve | Require a second approver, with no bypass | Step 3.4 |
| Commit to model neutrality | Yes | Step 3.2 |

## Files

| File | Holds |
|---|---|
| [01-current-state.md](01-current-state.md) | What exists, with paths |
| [02-gap-analysis.md](02-gap-analysis.md) | Every feature classified and mapped |
| [03-target-domain-model.md](03-target-domain-model.md) | Entities and the graduation of one record |
| [04-target-architecture.md](04-target-architecture.md) | Surfaces, modules, enforcement, flows |
| [05-refactor-roadmap.md](05-refactor-roadmap.md) | Steps with risk and verification |
| [06-adrs/](06-adrs/) | Nine decisions |
| [07-open-questions.md](07-open-questions.md) | Conflicts and open decisions |

**Limits.** The findings come from reading source at commit `5f61f73`; nothing was run. Effort sizes are rough.
