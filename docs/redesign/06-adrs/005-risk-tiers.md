# ADR 005 · Three risk tiers over the existing ceiling

**Status:** proposed, 31 December 2026 · **Report:** §1 point 9, §5.4, §6c, §6g, §7 opportunity 3

## Context

A permission ceiling exists and the strictest rule wins (`packages/agent/src/permission/policy.ts:97-99`). Writing rules
takes expertise that a small IT team may not have. Constant prompts make people stop reading. At launch, every write to a
company system still needs a person.

## Decision

Three named tiers: **1 Read-only, 2 Assisted, 3 Sensitive** (table in 04 §6). A tier compiles to ordinary permission rules
and joins the ceiling, so there is one engine and no second rule system. Admin sets the tier; Studio only proposes one.
At launch no tier permits an unconfirmed write, and "always allow" cannot cover a write. Later, autonomy is granted to one
reversible action at a time, on evidence, and can be taken back automatically.

## Alternatives

| Alternative | Why not |
|---|---|
| Expose raw rules only | Too many settings for a small team (§6f) |
| A risk score per call from a model | Hard to explain to an auditor |
| More than three tiers | More choices without a clear rule for each |
| Allow low-risk writes at launch | Conflicts with §6g |

## Consequences

- Admins choose a word instead of writing rules. Experts can still tighten the ceiling.
- Prompts will be frequent at launch. Batching in the Inbox and "Change this" soften that.
- Agents with an explicit "allow" on writes will begin to ask. An observe report lists them first.
- Tier quality depends on correct tool risk labels, so changing a label needs review too.
