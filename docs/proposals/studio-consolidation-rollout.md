# Studio consolidation: rollout and verification

Planning only · 2026-12-21 · Repository snapshot `560ec13` · [Architecture and decisions](studio-consolidation.md)

Start with the inventory. The initial findings are examples, not a complete audit. No wave is authorized by this
document. Breaking API changes, production migration and removal of persisted data each require explicit approval.

## Inventory before changing behavior

Trace each Studio action through the [route contracts](../../packages/contracts/src/api.ts), client, server policy,
handler, Builder service and store. Include API operations with no Studio screen and tables maintained by background jobs.

| Inventory | Record for every entry |
| --- | --- |
| Studio | URL, user task, role, owning component, data sources, write actions, duplicate entry points and deep links. |
| API | Method, path, schemas, auth policy, ownership rule, side effects, Studio/Chat/CLI callers, known external users and compatibility plan. |
| Database | Table, migration scope, readers and writers, keys, indexes, constraints, retention, sensitive fields and transaction boundaries. |

Classify overlaps as identical logic, shared presentation, distinct business rules or legacy compatibility.
An unknown caller is not proof of an unused route. Distinguish writes that create versions or move labels from
writes that change what a new run reads. Those effects do not always coincide.

Seed the duplication inventory from the [design evidence](studio-consolidation.md#where-duplication-matters): YAML
readers (share), manifest transport (reuse typed client), catalog lookup (fix source identity), review queue (reuse
presentation only). Also compare list/filter, revision conflict, version/diff/history, import/export and audit UI
across domains; mark uninspected pairs as candidates, not duplicates. Compare transaction and label bookkeeping
across stores separately from constraints, attachments, MCP review, credentials and run pins that must stay distinct.

## API lifecycle compatibility

Paths below are relative to the stated prefix; use the [contracts](../../packages/contracts/src/api.ts),
[policy](../../apps/server/src/auth/policy.ts) and [Builder](../../packages/builder/src/builder.ts) for exact shapes.
Preserve typed errors and conflicts, status codes, validation, auth and historical reads before switching callers.

| Resource | Existing write and release paths | Required compatibility proof |
| --- | --- | --- |
| Agents (`/api/agents/:agentID`) | `PUT /draft` saves only, with optional `expectedRevision`; `POST /versions` publishes a changed draft; `PUT /labels/:label` promotes or rolls back to an existing version. Legacy `PUT` requires `revision` and publishes changed content. Writes are admin-recent. | Stale writes with a supplied revision conflict; draft leaves labels and history alone. Compare legacy create/update and explicit publish with `autoPromote` on and off; preserve response shapes, hashes, exact run pins and label compare-and-set. |
| Default agent runs | Before the first publication, including after a draft-only manifest import, the default selector reads the draft. Once versions exist it follows `production`. | Edit each kind of agent without publishing. Verify the next default run sees the edit only for the unpublished agent, with no label movement in either case. |
| Registry (`/api/registry/:itemID`) | `PUT` updates and publishes changed versioned content; `POST /versions` explicitly publishes or reuses the version and can move `production` even when unchanged if `autoPromote` is on. `PUT /labels/:label` moves a label. Update is admin-recent; publish/promote and `POST /guardrail/test` are admin. Legacy MCP is not label-versioned. | Compare both settings and unchanged content, revision conflicts, releases/checks and pins. Check promotion gates for skills, prompts and policies; preserve legacy MCP drift review. |
| Registry guardrails | Normal compilation uses the current item, not the production label. The promotion gate skips guardrails. | With `autoPromote` off, edit a guardrail and verify the next run uses the edit. Moving a label back must not be mistaken for runtime rollback. Check the sample test endpoint separately. |
| Toolboxes (`/api/toolboxes/:toolboxID`) | `PUT` edits a draft; admin-recent `POST /publish` and `POST /rollback`. Rollback creates a new patch from older published content. `POST /reviews/:reviewID/approve` is admin-recent; `POST /changes/:changeID/approve` uses its own resource authorization and checks. | Keep immutable versions, range resolution, stale-head conflicts, deprecation/yank, rollback provenance and review checks. Test that existing exact pins do not change. |

## Sequence and acceptance criteria

Waves 2 and 3 can proceed independently after wave 1. Wave 4 follows wave 2. Wave 5 requires both 3 and 4.
From wave 5 onward, proceed in order. A deferred database migration does not block compatible client improvements.
Knowledge UI depends on approved scope and an access/ownership review, not database consolidation. Profile stays behind
the local-only gate; shared rollout is excluded without a separate decision. Toolbox storage joins only after independent
semantic-version, review and rollback parity. Audit filtering depends on the existing stream-specific access rules.

| Wave | Scope | Evidence required to finish |
| --- | --- | --- |
| 0 | Inventory and baseline | Cross-check routes against policies and consumers, tables against migration plans, screens against navigation. Record unknowns and existing test failures. |
| 1 | Contracts | Compare response shapes, validation, conflicts, pagination, file formats and session handling. Document every compatibility exception. |
| 2 | Studio helpers | One YAML reader serves both importers. JSON, YAML, Markdown, ZIP and malformed inputs retain their existing resource-specific behavior. |
| 3 | Builder services | Existing callers keep their interface. Tests prove stale writes fail and failed validation leaves storage unchanged. |
| 4 | Navigation | Old links resolve. Keyboard navigation, narrow screens, English and Vietnamese labels, and role-specific visibility work. |
| 5 | Integrations | Two same-named tools resolve to the intended sources. Agent selections retain subsets and versions. Connections expose metadata only. |
| 6 | Governance | Both review types enforce their own rules. Draft saves leave labels unchanged. Verify default run selection and guardrail behavior separately. Audit filters and exports respect access boundaries. |
| 7 | Storage design and rehearsal | For each eligible resource, prove parity and rollback on an isolated database. Record any resource that must stay in its current store. |
| 8 | Consumer transition | Move clients individually. Compare old and new results. Perform any approved storage cutover separately from the client switch. |
| 9 | Legacy retirement | Confirm migration of known consumers and review usage over an agreed window. Retain compatibility paths where callers remain unknown. |
| 10 | Final verification | Repeat regression, permission, integrity and performance checks. Compare with wave 0 and account for every difference. |

## Storage migration and rollback gates

1. **Set the gates before rehearsal.** Map legacy constraints and transactions. Record representative data volume and
   concurrency, baseline p95/p99 timings for list/history/resolve/save/promote, and numeric limits for latency and
   regression, backlog drain, write freeze and recovery time. Recovery point objective: zero acknowledged writes lost.
   Database and service owners must agree on the remaining targets; no values or approvals are recorded here.
2. **Rehearse on an isolated copy.** Repeat backfill, restart and replay with concurrent writes, deletes and failed writes;
   prove no gaps or double application. Compare counts, IDs, owners, revisions, hashes, labels, releases, references,
   authorization and representative query plans. Require zero unexplained differences and measure restore and rollback
   both before and after writes resume. Use new migration steps; never edit shipped steps.
3. **Get explicit approval before any production backfill.** Name the approver, scope, window, stop thresholds and operator.
   Keep the legacy store authoritative. Pair the consistent snapshot with a durable ordered change log or equivalent
   capture starting at its watermark; replay concurrent creates, updates, deletions and background writes idempotently.
4. **Get separate cutover approval.** Freeze all affected writers, including jobs and direct API writes; drain in-flight
   work, apply through the final watermark and compare again. Switch one resource at a time; check reads and permissions
   before reopening writes. On failure, keep the legacy writer. Never enable two authoritative writers.
5. **Prove lossless rollback after reopening.** Retain target-side changes from the switch watermark. On failure, freeze
   and drain, replay all acknowledged changes back through the rehearsed reverse mapping, verify parity, then switch
   back and reopen. If a target write cannot be reversed losslessly, block cutover.
6. **Observe before retiring.** Agree on a timed observation window; track lag, parity, errors, latency, auth refusals
   and legacy caller traffic. Keep the old data, compatible routes, recovery capture and a tested restore available.
   Retire only after thresholds hold and known consumers are migrated; unknown callers retain compatibility. Require
   separate explicit approval for legacy data removal.

## Verification and release evidence

Use the [repository checks](../../AGENTS.md) for future implementation: `bun run check` and `bun run test` at the root.
Run store contracts against memory and an isolated PostgreSQL instance using `XONE_TEST_DATABASE_URL`. A memory-only
pass does not establish database parity. Verify direct API refusal as well as hidden UI controls.

Record the revision, scope, command, exit status, failed cases and unverified coverage. Compare authorization failures,
revision conflicts, import errors and latency with the baseline. Stop on unauthorized access, data loss, a production
label moving during a draft save or any unexplained record mismatch. Keep logs free of credentials and personal data.

Before scheduling the affected waves, the product owner must confirm Knowledge and Profile scope, the API owner must set
the compatibility window, and the database owner must define recovery and performance limits. These remain open.
