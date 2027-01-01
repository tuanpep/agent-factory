# ADR 009 · Evidence outlives content

**Status:** proposed, 31 December 2026; run facts built ahead of the legal answer, see "Assumption" · **Report:** §5.3 "Offboarding", §6c, §6g. Added because the code review found a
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
  (step 1.6) were to wait for the answer.
- Facts are derived at the end of each run, revised when a person later settles an uncertain write, and must be tested to hold no content.

## Assumption: no legal answer yet

07 Q3 (may evidence that names a person survive their erasure request?) **has not been answered**. The project owner
asked for run facts to be built anyway, on the assumption that they may be kept:

- A fact holds no message text and no personal content beyond identifiers. It names a person by user ID only, never by
  name or email address, so deleting the account leaves no name in it.
- Facts are append-only and nothing in the product removes them, not even account deletion or an erasure request.

If the legal answer requires erasing or masking, this decision and the `run_fact` store change. A release that reaches
people covered by such a request should not ship before Q3 is answered.

## As built (step 1.6)

- One fact per ended run, in `run_fact`, outside the chat's tables. It is written when the run ends, a new revision when
  a write is settled later (audited as `config.run.write_settled`), and again before a chat is deleted if it is out of
  date. A deletion is refused if the facts cannot be stored. Runs that ended earlier are recorded at server start, a
  page at a time.
- A fact holds run, session, agent, person, account, trigger and key IDs, the agent version or draft revision and its
  hash, the model name, the work class (ADR 008), status, counts, times, token usage and cost, and for each action,
  approval and write its tool name and fixed words. A tool name the run did not have is recorded as `unknown`. A
  reviewer's reference and link are left out. The agent's scope and team are those at the time of first recording.
- Deleting a chat now also deletes the runs its runs delegated, which held text from it.
- Admins read facts at `GET /api/audit/runs`.
- Agent test suite runs are not stored at all, so they have no fact; draft runs are recorded as `test`.
