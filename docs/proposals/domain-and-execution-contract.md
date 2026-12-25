# Yellow Duck domain model and execution contract

**Proposed for review · 2026-12-23 · Code snapshot `8b0e9ec`**

**Decide which candidate may run before validating its business input.** Builder should authorize the request and
resolve one immutable candidate. The engine should use that candidate for validation, launch and recovery without
looking up a mutable label again. A candidate fixes behavior, not the right to perform future actions.

This is the first design review from the [platform blueprint](platform-blueprint.md). It proposes policy and
compatibility changes separately from the first correctness fix. It does not authorize implementation, deployment
or migration. The evidence is static inspection, not a reproduced defect.

## 1. The first decision: what did the builder test?

Suppose production requires a reference number, but saved draft 24 requires a PDF receipt and amount. A builder
uploads the PDF and selects **Test saved revision 24**. If revision 25 has already replaced it when Builder resolves
the request, reject the stale request before invoking a model. If the save happens after resolution, run the captured
revision 24. Do not silently substitute revision 25. A production label move must have no effect on this draft test.

| Evidence at the snapshot | Why it matters |
|---|---|
| [Draft](../../packages/contracts/src/agent-spec.ts#L322) carries a revision and hash. [Studio Test](../../apps/studio/app/%28workspace%29/agents/_components/agent-test-panel.tsx#L51) sends `draft: true` and a task. | The server cannot tell which saved revision the builder saw. |
| The [run handler](../../apps/server/src/handlers/run.ts#L73) validates against an ID lookup. [Engine.begin](../../packages/agent/src/engine.ts#L569) considers session pins and selectors later. | The schema used for validation may differ from the schema used for execution. Test both acceptance and rejection. |
| [Builder's default](../../packages/builder/src/builder.ts#L4545) selects a draft when there are no versions. | Omitting the selector is not proof that a published version will run. |
| [Run creation](../../packages/contracts/src/run.ts) already supports draft, label and version selectors. Stored runs have tool and part pins. | Extend the existing contract. A draft revision must not masquerade as a published version. |

## 2. Ownership and authority

Keep the existing user and resource boundaries. Do not introduce a new tenant hierarchy to fix execution identity.
Resource ownership answers who may manage a record. Execution authority answers what this caller may do now.

| Resource | Decision owner | Proposed rule |
|---|---|---|
| Agent and mutable draft | Builder agent catalog | Keep one stable agent ID. Save with a revision precondition. Editing, testing and publishing are separate rights. |
| Shared toolbox, prompt, skill, policy or knowledge base | Its existing resource owner in Builder | Resolve by stable ID. Preserve each resource's visibility, maintenance and use rules. Referencing it grants no new access. |
| Version, release and deployment | Builder publishing and promotion logic | A version freezes one spec. A release binds resolved dependencies. A deployment points to a release. Moving a label changes future selections only. |
| Session, run and artifacts | Builder access decisions; engine and artifact stores hold state | Check session management and file membership separately. An administrator managing someone else's session does not inherit their personal connections. |
| Connection or secret | Connection owner and credential resolver | Resolve the authorized credential at use time. Store no credential values in plans, events or evaluation evidence. |
| Wait and external effect | Engine, subject to current Builder access decisions | Bind a reply to the expected actor, run, call, attempt and reviewed payload. An approval is not a reusable grant. |

The [route policy](../../apps/server/src/auth/policy.ts#L101) classifies draft reads and run creation as authenticated,
but draft saves and publishing require recent admin authentication. [Builder access](../../packages/builder/src/access.ts)
also distinguishes owners, administrators and toolbox maintainers. Neither a browser cookie nor a draft read proves
permission to execute a draft.

**Recommended policy change, subject to approval:** initially allow explicit draft tests only for administrators
using an authorized interactive or API credential with the required scopes. Preserve the stronger checks on saves
and publishing. Do not widen draft read access. For normal callers require a published target, including when no
version exists. Inventory draft-only agents and non-admin testers before enabling this restriction. If contributors
need testing, define a separate resource-scoped grant rather than inferring it from toolbox maintenance.

For review, use the authenticated administrator's session under normal session checks, or an administrator's
personal access token with both `admin` and `write` scopes. Do not add a fresh sign-in requirement for testing
alone. Keep any stricter checks on individual actions. These are proposed admission rules, not a description of
all effective permissions today. Record current allow and deny outcomes by credential and selector in slice A.

## 3. Candidate identity and selection

A **selector** asks for a target. A **candidate** records the exact resolved behavior. A **run** records one use of
that behavior. Multiple runs can use one candidate without sharing inputs, history, access rights or outcomes.

| Identity | Required evidence |
|---|---|
| Saved draft | Agent ID, draft revision and existing spec hash |
| Published agent | Agent ID, immutable version and existing content hash |
| Resolved behavior | Root identity plus resolved part and tool pins, child targets, model selection, effective behavior settings and compiler format version |
| Run | Run ID, candidate reference, actor, server-derived origin, session and parent references, authorized input and attachment references |

Record a requested label for audit, not as the recovery key. A hash verifies content but cannot restore it. Retain
an immutable draft snapshot or a protected reference to one. Reuse existing immutable versions where possible.
If a provider alias, knowledge source or external service can change, identify that limitation in evidence. Equal
configuration does not guarantee equal model output or external data.

Publishing creates a different root identity. Carry test evidence forward only if the published spec content and
resolved behavior match the tested draft, excluding revision and publication metadata. Record both identities and
the comparison. If a dependency moved or the comparison is unavailable, rerun the cases on the published candidate.

| Entry point | Selection rule |
|---|---|
| New Chat or API run | Authorize the requested version or label, or resolve the default once. Never fall back from an unknown explicit selector. |
| Studio Test | Require an explicit saved revision in the new UI. Start a separate test session so production history and attachments cannot leak into the test. |
| Session continuation | Use the effective session agent after any handoff. Preserve existing version and policy pins. Reject conflicting requests. Resolve remaining live references once per new run, not per step. |
| Message during an active run | Authorize the session and accept only supported plain text for the existing run. Reject new selectors, structured inputs and attachments. Do not create another run. |
| Agent key | Keep the bound agent and new-run-only restrictions. Proposed default: published production only, no caller-supplied override. |
| Cron or webhook | Use the configured authorized published target and unattended policy. Payload fields cannot select a draft or grant a role. |
| Delegation or handoff | Use the parent's resolved child target, inherited restrictions and current access. Transfer the conversation only for an authorized handoff. |
| Recovery | Restore the stored candidate and compatible checkpoint. If unavailable, stop as interrupted with a safe reason. Never substitute today's default. |

## 4. Admission, persistence and recovery

```text
Caller → Server: parse request shape, authenticate, establish trusted origin
       → Builder: authorize actor, session and requested selection
       → Engine: determine continuation or queued text from the session snapshot
       → Builder: resolve allowed target and dependencies once for a new run
       → Engine: validate business input against that candidate and verified file metadata
       → Store: commit run with candidate reference and expected session head
       → Worker: launch the captured agent, enforce current access, record outcome
```

These are logical calls through existing ports, not network services. Builder supplies authorization and resolution
to the engine. The agent package must not import Builder. Non-HTTP entry points supply a trusted actor and origin
through the same boundary. A queued message exits before new candidate resolution and validation.

1. **Capture.** Read the root and all mutable dependency references from one consistent catalog snapshot. Where
   stores cannot share a snapshot, collect each value with a non-reusable revision, then recheck every revision
   after the last read. Accept only if all are unchanged. Otherwise reject the attempt, including when a source
   cannot establish consistency. Do not retry against a newer revision without the caller's intent.
2. **Validate.** Check session access and file membership before returning candidate-specific errors. Use the same
   compiled input contract for validation and rendering. Invalid input creates no run and invokes no model or tool.
3. **Commit.** Persist immutable content before referencing it. Atomically create the run and bind its manifest
   with the [existing session-head check](../../packages/agent/src/engine.ts#L619). A lost race creates no second
   worker. Do not require one transaction spanning object storage, catalog storage and an external provider.
4. **Execute.** Use the captured compiled agent. Before sensitive reads, credential use, writes or child dispatch,
   enforce both the pinned restrictions and current mandatory policy. Revocation can narrow authority, never expand it.
5. **Resume.** Claim one valid reply atomically against expiry and cancellation. Recompute affected resources after
   edits and request fresh approval for changed intent. Recheck authority before dispatch. Reconcile an uncertain
   remote write using its stable effect identity; if that fails, require review rather than repeating it.
6. **Finish.** Guard output before persistence, then revalidate any redacted object. Persist only a valid result or
   an explicit failure. Separate a business rejection from execution failure and a confirmed write from a proposal.

## 5. Implementation boundaries and user experience

| Existing home | Proposed change |
|---|---|
| [Run contract](../../packages/contracts/src/run.ts) and [routes](../../packages/contracts/src/api.ts) | Add an optional positive `expectedDraftRevision` only with `draft: true`. Expose safe resolved identity on authorized run reads, not the private manifest. Preserve existing errors and clients through the transition. |
| [Builder](../../packages/builder/src/builder.ts) and [Access](../../packages/builder/src/access.ts) | Own selector eligibility, exact dependency resolution and current resource permissions. Return an immutable candidate through the engine port. |
| [Engine](../../packages/agent/src/engine.ts) and [input](../../packages/agent/src/input.ts) | Keep one session decision, validate the candidate, launch without a second lookup and restore by pins. Keep memory and PostgreSQL store guarantees equivalent. |
| [Server handler](../../apps/server/src/handlers/run.ts) | Retain transport parsing, trusted identity, artifact metadata lookup and HTTP error mapping. Remove independent schema selection once admission covers all callers. |
| [Studio Test](../../apps/studio/app/%28workspace%29/agents/_components/agent-test-panel.tsx) | Display the saved revision, distinguish unsaved edits, upload into the test session and send the revision. On conflict offer refresh and review, never an automatic rerun. |
| [Chat run state](../../apps/chat/modules/agent/lib/run-state.ts) and shared UI | Present authorized results, warnings, citations, files and pending actions consistently after reload. Do not expose draft controls or private dependencies to Chat. |

Draft requests without a revision can capture the current authorized draft at resolution but cannot claim
it matches the editor's view. Mark that distinction in test evidence. Keep existing active runs on compatible
workers. Never synthesize missing historical pins from current labels.

## 6. Migration slices and acceptance evidence

Each slice depends on evidence from the preceding work. A passing baseline is a finding, not a reason to change
working behavior. Keep policy decisions separate from correctness fixes.

| Slice | Prerequisite | Proof required before proceeding |
|---|---|---|
| A. Characterize current behavior | Authorized tester and distinct draft and production schemas | With a real client/server and scripted model, submit a receipt with amount and a reference number alone to each target. Include wrong media type and a foreign file. Record baseline results before diagnosing. |
| B. Unify selection and validation | Recorded baseline and a controlled way to move a label | After resolution, move the label and verify the original schema, model request and stored pins agree. Test explicit version, session pins, stale revision, queued text and concurrent continuation. |
| C. Decide and enforce selector policy | Caller inventory and approved access rules | Prove allowed draft tests and denied unauthorized drafts, key overrides and trigger overrides. Verify no model call or sensitive error on denial. |
| D. Persist recoverable candidates | Consistent candidate capture and agreed retention rules | Rehearse additive storage changes in isolation. Run identical memory and PostgreSQL cases for draft replacement, restart, lost ticket responses, missing snapshots and revoked access. Verify old records remain readable. |
| E. Switch clients and release evidence | Recovery proof and an approved release policy | Compare Studio, Chat and API results live and reloaded. Move a dependency between testing and publication and prove evidence cannot silently transfer. Verify rollback with an active pinned run. |

Slice B proves validation and launch in the same process using the pins already stored. It does not make a draft
recoverable. Until slice D passes, keep the new draft path in isolated tests and mark interrupted attempts without
re-resolving the draft. Existing production recovery stays on its current path.

Ship compatible readers before writers. Pilot with draft tests, then one release label. On mismatch, stop new
admissions on the affected path, restore the prior binding and drain or explicitly cancel pinned work on compatible
workers. Preserve audit records and additive storage. Do not restore revoked access as part of rollback.

## 7. Decisions requested from reviewers

| Reviewer | Recommended decision | Consequence if deferred |
|---|---|---|
| Product and access owners | Approve the initial administrator-only draft test policy, published-only defaults and agent-key restriction, or name the callers needing explicit exceptions. | Keep selector policy changes separate from the validation fix. |
| Runtime and storage owners | Approve immutable draft snapshots for the supported recovery window and define retention and deletion obligations. | Do not promise draft recovery when the original content is unavailable. |
| Release owners | Define mandatory cases, limits and reviewers. Rerun on the first published candidate. Require recorded equivalence for any later reuse. | Keep promotion disabled for targets without rules. Rerun cases when equivalence is unproven. |

Start with slice A. If the baseline already passes, report that result and investigate the remaining mismatch risk
before changing production behavior. None of the proposed acceptance checks are reported as passed here.
