# ADR 004 · One agent record from personal to company

**Status:** proposed, 31 December 2026 · **Report:** §1 point 3, §6d, §7 opportunity 2

## Context

The report wants graduation without a copy, as the product's signature. Two things pull against that. The approved agent
marketplace installs *copies* (`docs/proposals/marketplace.md`, "Summary"). And one history means personal text may sit in
old versions.

## Decision

Keep one agent ID and one record for life. Graduation changes scope, owner, identity, tier and state, and publishes a new
cleaned version. Governance fields live beside the versioned definition, in `agent_record`, so they never change a version
hash. Versions from before the first approved one are visible only to the creator and approvers. Memory, conversations
and connections never carry over. While a promotion waits, the candidate sits in an approval and the agent stays
personal and `active`, so a rejected promotion changes nothing for the creator.

## Alternatives

| Alternative | Why not |
|---|---|
| Copy into a new company agent | The pattern the report wants to beat; two records drift apart |
| Put owner and state in the spec | Changing an owner would create a version and change hashes |
| Same record, full history visible to all | Leaks personal text |

## Consequences

- Evidence and audit stay unbroken from the first draft.
- Stripping is harder than copying (§7) and must be tested hard (step 5.2).
- After promotion the creator is no longer the only one in charge. If they want a private variant, they start a new
  personal agent.
- Templates may still be copied: a template is a starting point, not an agent being promoted (07 C1).
