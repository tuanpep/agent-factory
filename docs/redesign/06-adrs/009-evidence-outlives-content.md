# ADR 009 · Evidence outlives content

**Status:** proposed, 31 December 2026 · **Report:** §5.3 "Offboarding", §6c, §6g. Added because the code review found a
problem the report does not mention.

## Context

Deleting a chat removes its runs, events, writes and approvals (`packages/agent/src/store/postgres.ts:531-541`). Deleting
an agent removes its versions and approvals (`packages/builder/src/agent-store/postgres.ts:513-515`). An audit log, a legal
hold or an evidence pack built on top would have holes that any user can make.

## Decision

Separate **content** (messages, files, memory) from **evidence** (who, what, when, which version, which approval, which
action, what it cost). Content follows retention and can be deleted by its user. Evidence holds no message text, follows
the audit period, and cannot be removed through the product. Agents are retired, never deleted. A legal hold keeps content
too.

## Alternatives

| Alternative | Why not |
|---|---|
| Block users from deleting | Hostile, and may conflict with privacy rights |
| Keep everything and only hide it | Turns deletion into a false promise |
| Send evidence only to an outside log | Customers without one would have none |

## Consequences

- Backups are outside the product. Deletions are applied again after a restore (04 §5).
- Deletion must be explained honestly: the text goes, a record that work happened stays.
- Evidence still names people. Whether it must be erased or masked on request is a legal question (07 Q3). Run facts
  (step 1.6) are not built until it is answered.
- Facts are derived at the end of each run, revised when a person later settles an uncertain write, and must be tested to hold no content.
