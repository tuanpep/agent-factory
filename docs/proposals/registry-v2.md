# Proposal: Registry v2, versioned skills, prompts, policies and agents

Status: draft for discussion, 2026-12-19. Companion to `toolbox-v2.md`, which covers toolboxes and MCP servers. This
one covers the rest of the registry (`skill`, `prompt`, `policy`) and the agent itself, and the release pipeline that
ties them together.

## Summary

Toolboxes already have immutable versions, hashes and run pins. Everything else an agent is made of does not:

1. **Edits go live everywhere at once.** `Registry.Item` is replaced in place (`registry.ts`: "Editing one changes every
   agent that uses it"). A typo fix and a rewrite of a company policy prompt both reach every agent on the next run,
   with no staging, no review for owners and no way back except retyping the old text.
2. **No history.** The store keeps one row and an optimistic `revision` counter (`builder/src/revision.ts`). Nobody can
   see what a skill said last week, diff two states, or say which text a given run used.
3. **Runs do not record what they ran.** `Run.pins` covers toolbox tools only. The agent spec, its prompt blocks, skills
   and policies at the time of a run are not recorded, so a bad answer cannot be traced to the change that caused it.
4. **Agents are unversioned too.** `AgentStore.update` overwrites the spec. A Studio edit changes what every open Chat
   session talks to, mid-conversation.
5. **No promotion step and no gate.** There is no "try this on staging first", no checks before an item reaches
   production users, and no protected path for who may change what production uses.

The proposal: **one release model for every agent part, the one almost every platform converged on: a mutable draft,
immutable numbered versions, and movable labels (`production`, `staging`, custom). Agents and sessions refer to a part
by label or exact version; every run records the exact versions and hashes it resolved. Publishing and promotion are
separate steps, promotion to `production` is protected and can be gated by checks.** Toolboxes keep the semver ranges
of `toolbox-v2.md`, because their compatibility can be computed; prose cannot, so labels replace ranges for it.

## 1. Where we are

| Area        | Today                                                                                  | Where                                                    |
| ----------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Kinds       | `policy`, `skill`, `mcp`, `prompt` in one registry; referenced by ID from agents       | `packages/contracts/src/registry.ts`                     |
| Storage     | One row per item, replaced on save, compare-and-swap on `revision`                     | `packages/builder/src/registry-store.ts`, `revision.ts`  |
| Skill files | Added/removed through their own routes; each add/remove rewrites the live item         | `packages/builder/src/builder.ts` (`replaceItem`)        |
| Agent       | `AgentSpec.Info` replaced on save; `prompts`, `skills`, `policies` are bare ID arrays  | `packages/contracts/src/agent-spec.ts`, `agent-store.ts` |
| Toolboxes   | Draft + immutable integer versions, hash, `ToolboxRef.version`, `Run.pins`             | `toolbox.ts`, `toolbox-store.ts`                         |
| Run record  | `agent` name, `model`, toolbox `pins`; nothing about prompt/skill/policy/agent content | `packages/contracts/src/run.ts`                          |
| Delete      | Refused while an agent uses the item (`Registry.Usage`)                                | `registry.ts`                                            |
| Evals       | None                                                                                   | —                                                        |

Keep: IDs as references (renames break nothing), usage-based delete refusal, category, compare-and-swap writes, the
policy ceiling, the rule that agents and their parts are data created through the API.

## 2. What other platforms do

### 2.1 Prompt and skill registries

| Platform                                | Versions                                                                       | Pointers                                                                                                   | Notable                                                                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Langfuse** prompts                    | Every save is an immutable integer version                                     | Labels as pointers: `production` (default on fetch), `latest` (auto), custom (`staging`, `canary`, tenant) | Protected labels: only admins move `production`/`staging`. Fetch of a missing label is a 404, no silent fallback. Rollback = move the label |
| **Langfuse** skills (beta, Nov 2026)    | Same model applied to skill folders; each push is a full snapshot of all files | Same labels; CLI installs by label or pins a version                                                       | Moving a label does not change already installed copies until `update`; exact pins unaffected                                               |
| **MLflow / Databricks** prompt registry | Immutable versions with a commit message, side-by-side diff                    | Mutable aliases (`production`, `champion`)                                                                 | Tags per version separate from aliases; aliases used for A/B and rollback                                                                   |
| **LangSmith** prompts                   | Commits with hashes                                                            | Tags; `staging` and `production` reserved and only set through a promotion flow                            | Webhooks on commit and tag events carry the new manifest, used to sync prompts into git or trigger CI                                       |
| **PromptLayer**                         | Versions                                                                       | Release labels, protected labels, percentage or segment routing between labels                             | A/B by label                                                                                                                                |
| **Braintrust**                          | Versions                                                                       | Environments (dev/staging/prod) per prompt slug                                                            | Promotion gated by eval scores in CI; Playground edits and git-authored prompts go through the same gate                                    |
| **OpenAI** reusable prompts             | ID → latest, or pin a version                                                  | None                                                                                                       | Deprecated; OpenAI now advises keeping prompts in versioned code. A dashboard-only registry with no export API was the failure mode         |
| **Claude API** skills                   | Versions with IDs (epoch timestamps)                                           | `latest` alias; requests pin `skill_id` + `version`                                                        | `latest_version` on the skill object                                                                                                        |

### 2.2 Agent registries

| Platform                            | Model                                                                                                                                       | Notable                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Amazon Bedrock Agents / Flows**   | Working `DRAFT` + immutable numbered versions + aliases; a test alias points at the draft                                                   | Rollback = point the alias at an earlier version; teams get confused when the draft drifts from the alias they test                                                                                                                                  |
| **Microsoft Foundry Agent Service** | Any change, even one prompt edit, makes a new immutable version; a selector picks the active version; stable endpoint                       | Recommends pinning production; publishing is a separate step that wraps a version as an application; Foundry toolboxes are versioned the same way                                                                                                    |
| **Claude Managed Agents**           | Each update that changes config makes version N+1; no-op updates return the current one; updates can be conditional on the expected version | Sessions pin a version: running sessions keep theirs, new ones get latest unless pinned. A coordinator keeps the subagent version it was created with. The cookbook advises production callers to pin and put the pinned number under change control |

### 2.3 Package-style distribution

| Source                                        | What applies                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Agent Skills spec** (`SKILL.md`)            | Portable folder: frontmatter (`name`, `description`, optional `metadata` map where `version` lives) + body + resources. Our skill is already this shape minus the file format |
| **Claude Code plugin marketplaces**           | `version` field: users update only when it changes; without it every git commit is a version. Sources pin a `ref` or `sha`                                                    |
| **npm / Cargo / Terraform**, **MCP Registry** | Semver + lock file; published entries are immutable and never ranges. Already adopted for toolboxes in `toolbox-v2.md`                                                        |

### 2.4 What they agree on

1. **Draft → immutable version → movable pointer.** Every serious registry separates "save" from "release". Nobody
   edits a released version in place.
2. **Consumers refer to a pointer or an exact version, never "whatever is newest" in production.** `latest` exists
   for development only; production is a protected label or an exact pin.
3. **Rollback is a pointer move**, instant and auditable, not a re-edit.
4. **The thing that ran is recorded** (Langfuse links traces to prompt versions; Managed Agents sessions pin).
5. **Promotion is a privileged act** (protected labels, reserved tags) and the place to put an eval gate.
6. **A portable file format and an API/CLI**, so prompts can be reviewed in git without git becoming the store.
7. **Integers, not semver, for prose.** Prompt platforms number versions 1, 2, 3; semver is used where compatibility is
   machine-checkable (packages, tool schemas).

## 3. Principles

1. **One release model for every part** (skill, prompt, policy, agent): draft, versions, labels. Toolboxes add semver on
   top because their diff is computable.
2. **Save is not release.** Saving changes only the draft. Nothing a user can reach changes until a label moves.
3. **Pin by label, record the exact.** Agents follow a label (default `production`); every run records the version and
   content hash of everything it used. That record is the lock file.
4. **A session keeps what it started with.** A Chat session pins the agent version at its first run; publishing never
   changes a conversation underway.
5. **Promotion is protected and can be gated.** Moving `production` needs maintainer or admin rights and, when
   configured, passing checks.
6. **Files are interchange, not truth** (same as `toolbox-v2.md` principle 6).

## 4. Proposed model

### 4.1 Versioned resource (shared shape)

```
Item head (id, kind, name, category, description, maintainers[], labels{name → version})
 ├─ Draft (spec, revision for compare-and-swap, basedOn: version)
 └─ Version (number, spec snapshot, hash, changelog, author, createdAt, deprecated?)
```

- **Versions** are integers from 1, immutable, with a SHA-256 `hash` of the canonical spec (the existing
  `builder/src/hash.ts`). Publishing a draft identical to the last version is a no-op that returns it (Managed Agents
  behavior).
- **Labels** are per item: `latest` (moved by the server on every publish), `production` (protected), `staging`
  (protected or not, per setting) and custom ones (`canary`, `team-finance`). Label names follow the `Category` regex.
- **Skill files** become part of the version: a file upload changes the draft, and the version records the file IDs
  and their hashes. File blobs are content-addressed, so a version never loses its files when a later draft removes one.
- **Name, category, description** stay on the head (they are metadata for pickers), except a skill's `description`,
  which the model reads to decide when to load it, so it is snapshotted in the version as well.

### 4.2 References from agents

```ts
/** A registry part: follow a label (default "production") or pin an exact version. */
export const PartRef = z.union([
  Id.Skill, // old form, means { label: "production" }
  z.strictObject({ skill: Id.Skill, version: z.number().int().positive() }),
  z.strictObject({ skill: Id.Skill, label: Label }),
])
```

Same for `prompts` and `policies`. Bare IDs keep parsing, so stored specs stay valid. Studio shows each part as
"follows production → v7" or "pinned v5 (v7 available)".

**Policies default to exact pins.** A policy widens or narrows what the agent may do, so following a label would let a
policy maintainer change another team's agent permissions silently. New agents pin the current version; the "update
available" flow (4.6) moves them. The ceiling policy is the exception: it is meant to apply everywhere, and follows
`production`.

### 4.3 Agent versions

Agents get the same shape: draft, versions, labels.

- **Studio edits the draft.** "Test" in Studio runs the draft (Bedrock's test alias).
- **Publish** makes version N. It snapshots the spec _as written_ (part refs with labels), not the resolved parts, so
  a prompt fix promoted to `production` reaches the agent without republishing it.
- **Chat starts sessions on the agent's `production` label** and pins the resolved agent version on the session. Later
  runs in that session use that version (Managed Agents behavior). A new session gets the new version.
- **Subagents** are referenced like parts (`{ agent, label }` or `{ agent, version }`), so a coordinator does not change
  when a subagent is edited, only when the subagent's label moves (or never, if pinned).
- API clients may target `?label=staging` or `?version=12` when starting a run, so a team can test a release over the
  API before promoting it.

### 4.4 The lock: what a run records

Extend `Run` with a resolved manifest, one entry per part, next to the toolbox `pins`:

```ts
export const PartPin = z.object({
  kind: z.enum(["agent", "skill", "prompt", "policy"]),
  id: z.string(),
  version: z.number().int().positive(),
  /** The label it was resolved through, if any. */
  label: z.string().optional(),
  hash: z.string(),
})
```

Recovery of a resumed run recompiles from the pins (as toolbox pins do today), so a promotion during a paused run does
not change its behavior. The run detail and audit export show the pins, so "which prompt text produced this answer" is
one lookup.

### 4.5 Release pipeline

```
 edit draft ──save──▶ draft (rev n)        any maintainer, or a contributor's change request (toolbox-v2 §4.5)
      │
   publish ──────────▶ version N           immutable, hash, changelog, diff vs N-1; moves `latest`
      │                  │
      │              checks run            validate refs, lint, saved test cases (4.7) against agents that use it
      │                  │
   promote ──────────▶ label `staging` → N  agents/sessions/API calls on staging pick it up on next run
      │                  │
   promote ──────────▶ label `production` → N   protected: maintainer/admin; blocked if required checks fail
      │
   rollback ─────────▶ move `production` back to N-1   instant; recorded; no new version needed
```

- **Publish and promote are separate API calls**, with one combined "Publish to production" button in Studio for small
  teams. A platform setting `registry.autoPromote` (default on during migration, see 7) makes publish also move
  `production`, which is today's behavior.
- **Impact before promotion.** Promoting shows every agent that follows the label (from `Registry.Usage`, extended
  with the label each one follows) and the diff. Exact pins are listed as unaffected.
- **Audit.** Every publish, label move and deprecation is an audit record (`who`, `item`, `from`, `to`, `reason`).
  These are platform audit records, not run events, so no change to `run-state.ts`.
- **Deprecate, do not delete.** A version in use by a pin or a label cannot be deleted; it can be deprecated (warns in
  Studio). An item is still refused deletion while anything uses it.

### 4.6 Updates for pinned consumers

Following a label is the automatic path. For exact pins (policies by default, anything a team chose to pin):

- Studio shows "v7 available" on the agent, with the part diff and changelog, and a one-click "update pin" that edits
  the agent draft (Dependabot-style). It does not publish the agent.
- A "pins behind production" list on the registry item page shows which agents lag and by how much.
- Later: an optional webhook on publish and label move (LangSmith style) for teams that sync to git or trigger
  external CI.

### 4.7 Checks and evaluation gate

Today there is nothing to gate on. Minimal first step, reusing what exists:

- **Static checks** (cheap, always on): every ref resolves; no label points to a deprecated version; skill body and
  description present; prompt under a size limit; policy parses and does not exceed the ceiling.
- **Saved test cases on agents**: a task plus assertions (answer contains / does not contain, tool called or not
  called, permission asked, finished without error). They run with the agent's model against a candidate resolution
  ("this agent, with skill X at the version being promoted"). For deterministic CI, the scripted model
  (`@xone/agent/model/scripted`) checks wiring; the real model checks behavior.
- **Gate**: a label can require that test cases of the agents following it pass before it moves. Off by default;
  failing checks show on the promote dialog and admins can override with a recorded reason.

LLM-as-judge scoring and A/B traffic splitting by label (PromptLayer, Braintrust) are later, only once teams use
staging and have test cases.

### 4.8 Manifest, export and CLI

Formats chosen to be readable in a pull request and portable:

- **Skill**: an Agent Skills folder. `SKILL.md` with frontmatter `name`, `description`, `metadata: { version, category,
xone-id }`, body as Markdown, attached files beside it. Import accepts any spec-valid skill folder, so skills written
  for other agent products can be brought in.
- **Prompt**: one Markdown file with the same frontmatter.
- **Policy**: YAML with `apiVersion: xone.dev/policy/v1`, `rules`, `noRemember`.
- **Agent**: YAML with `apiVersion: xone.dev/agent/v1`, refs by name + label/version, and an optional lock section of
  resolved pins for reproducible export.

Routes `GET /api/registry/:id/export?version=` and `POST /api/registry/import` (creates or updates a draft, never
publishes). The CLI proposed in `toolbox-v2.md` §4.7 grows `xone skill|prompt|policy|agent validate|diff|push|pull`,
so a team can keep parts in git and push drafts from CI with a bearer token. Promotion stays in Studio or an explicit
`xone promote` call that requires the same rights.

## 5. API sketch

Shapes start in `packages/contracts` (`registry.ts`, `agent-spec.ts`, `run.ts`); every route is classified in
`apps/server/src/auth/policy.ts`; Chat only gets the routes it calls, added to `apps/chat/lib/api-access.ts`.

| Route                                                                                                 | Purpose                                                                                               |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `GET/PUT /api/registry/:id/draft`                                                                     | Read and save the draft (`expectedRevision`)                                                          |
| `POST /api/registry/:id/versions`                                                                     | Publish the draft (`changelog`, `expectedDraftRevision`)                                              |
| `GET /api/registry/:id/versions`, `/versions/:n`, `/versions/:a/diff/:b`                              | History, one version, diff                                                                            |
| `PUT /api/registry/:id/labels/:label`                                                                 | Promote or roll back (`version`, `expectedVersion`, `reason`); protected labels need maintainer/admin |
| `POST /api/registry/:id/versions/:n/deprecate`                                                        | Lifecycle                                                                                             |
| `GET /api/registry/:id/usage`                                                                         | Agents with the ref form (label or pin) and what it resolves to                                       |
| `GET/PUT /api/agents/:id/draft`, `POST /api/agents/:id/versions`, `PUT /api/agents/:id/labels/:label` | Same for agents                                                                                       |
| `POST /api/agents/:id/tests`, `POST /api/agents/:id/tests/run`                                        | Saved test cases and running them against a candidate                                                 |
| `GET /api/registry/:id/export`, `POST /api/registry/import`                                           | Manifest in and out                                                                                   |

Existing `PUT /api/registry/:id` keeps working for one release as "save draft, publish, promote to production", so
current clients and Studio behave as today until they move.

## 6. Studio and Chat changes

- Registry item page: **Draft** (editor, "unpublished changes" badge), **Versions** (history, diff, changelog),
  **Labels** (which version each label points to, promote and roll back), **Used by** (agents, ref form, lag).
- Agent editor: each part shows "follows production → v7" or "pinned v5 · v7 available"; Test runs the draft; Publish
  and Promote buttons with the impact list.
- Chat: nothing changes for users, except that a session no longer changes behavior mid-conversation. The session
  header can show the agent version for support.
- Run detail: a "Resolved" panel listing the pins.

## 7. Migration

New steps at the end of each store's `STEPS`; no shipped step is edited.

1. Every registry item becomes version 1 from its current content, with `latest` and `production` pointing to it, and
   an empty draft based on 1. Skill files move to content-addressed keys referenced from version 1.
2. Every agent becomes version 1 with `production` on it. Bare ID refs keep meaning "follow production", which, with
   `registry.autoPromote` on, is exactly today's "always the current text".
3. Policy refs in existing agents are left as label refs (to keep behavior); only new agents default to pins.
4. `registry.autoPromote` defaults to on. Teams turn it off when they adopt staging; a later release flips the default
   for new installs.
5. Old runs have no part pins; the run detail says "not recorded".

## 8. Delivery plan

| Phase                                     | Scope                                                                                                              | Why this order                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| **1. History and run pins**               | Versions table, publish on save (auto-promote), hashes, `PartPin` on runs, history and diff in Studio              | Immediate value (traceability, undo) with no workflow change for anyone |
| **2. Labels and rollback**                | Labels, protected `production`, promote/rollback routes, `PartRef` with label/version, policy pins, usage with lag | Brings staging and instant rollback; the core of the release model      |
| **3. Agent versions and session pinning** | Agent draft/versions/labels, session pins, Studio Test on draft, API `label`/`version` on run start                | Stops edits from changing live conversations                            |
| **4. Checks and test cases**              | Static checks, saved agent test cases, optional gate on protected labels                                           | Needs phases 2–3 to have something to gate                              |
| **5. Manifest and CLI**                   | SKILL.md/prompt/policy/agent export-import, CLI shared with toolbox v2                                             | Git review and moving parts between installs                            |
| **6. Later**                              | Webhooks, LLM-judge scoring, label traffic splitting, change requests from contributors (reuse toolbox v2 §4.5)    | Only with demand                                                        |

## 9. Alternatives considered

- **Semver ranges for skills and prompts, like toolboxes.** The server cannot tell a breaking prose change from a typo
  fix, so the bump would be a guess and ranges would give false safety. Labels make the release decision explicit.
  Rejected; toolboxes keep semver because their diff is computable.
- **Keep live edits, add history only.** Gives undo and traceability but no staging, so every edit is still a
  production change. Good as phase 1, not as the end state.
- **Git as the source of truth** (load parts from a repo). Conflicts with "agents are data created through the API",
  needs a sync daemon, and non-developers lose the Studio flow. The manifest + CLI gives git review without it.
- **Use an external prompt manager (Langfuse, LangSmith, Braintrust).** Mature, but splits the source of truth, moves
  prompts and skill documents to a third party, and does not cover policies or our permission model. Langfuse can
  still be wired in later for tracing, keyed by our `PartPin` hashes.
- **Resolve labels at agent publish time instead of run time.** Simpler mental model ("the agent version is
  everything"), but every prompt fix then needs every agent republished, the toil toolbox v2 removes for tools.
  Rejected; the run pins give the same reproducibility.

## 10. Open questions

1. Should `staging` be protected by default, or open to every maintainer? Proposal: open; only `production` is
   protected. **Decided, see Decisions.**
2. Default for new skill and prompt refs: follow `production` (proposed) or pin? Policies pin (4.2). **Decided, see
   Decisions.**
3. Who may approve promotion of an item maintained by another team when their agents follow it? Proposal: the item's
   maintainers; consuming teams who need stability pin.
4. Retention: versions are small, but skill files can be 25 MiB. Keep every version, or garbage-collect file blobs of
   deprecated versions no run pin or label references after N days?
5. Should a session pin the resolved parts too, not only the agent version, so a promotion never changes a session
   mid-conversation? Proposal: yes for policies (permissions must not shift mid-session), label-follow for the rest.
   **Decided, see Decisions.**

## Decisions

Decisions for open questions 1, 2 and 5, plus how labels may be moved while writes are admin-only:

1. **Integer versions, never semver ranges, for prose.** Skills, prompts, policies and agents use integer versions
   starting at 1 plus movable labels (4.1). They never use semver ranges; semver stays on toolboxes only, where
   compatibility is machine-checkable (9).
2. **Default refs for new agents.** New skill and prompt refs follow the `production` label. New policy refs pin an
   exact integer version. The policy ceiling is the exception: it follows `production` so it applies everywhere.
3. **`registry.autoPromote` defaults to on**, matching today's behavior; teams turn it off when they adopt staging
   (7.4).
4. **Sessions pin permissions, follow labels for the rest.** A Chat session pins the resolved agent version and the
   resolved policy versions at its first run. Skills and prompts in that session follow their labels, so a prompt or
   skill promotion reaches later runs in an open session; a policy promotion does not change a session's permissions
   mid-conversation.
5. **Label movement while writes are admin-only.** Registry and agent writes stay admin-only for now
   (`apps/server/src/auth/policy.ts`: `registry.create`, `registry.update`, `registry.remove`, `registry.upload`,
   `registry.removeFile`, `registry.acceptReview`, `registry.test`, `agent.create`, `agent.update`, `agent.remove`
   are all `admin`; readers are `authenticated`). There are no maintainer roles yet, so both `production` and
   `staging` labels are moved by admins until maintainers and change requests land in phase 6. Once maintainers
   land, only `production` stays protected and `staging` is open to every maintainer (open question 1).

## Sources

- Langfuse prompt version control and labels: https://langfuse.com/docs/prompt-management/features/prompt-version-control ;
  protected labels: https://langfuse.com/changelog/2025-04-02-protected-prompt-labels ; prompt CI/CD:
  https://langfuse.com/resources/engineering/prompt-cicd ; skill management:
  https://langfuse.com/docs/skill-management/version-control , https://langfuse.com/changelog/2026-11-03-skill-management
- MLflow prompt registry and aliases: https://mlflow.org/docs/latest/genai/prompt-registry/manage-prompt-lifecycles-with-aliases/
  ; Databricks: https://docs.databricks.com/aws/en/mlflow3/genai/prompt-version-mgmt/prompt-registry/
- LangSmith prompts, tags and webhooks: https://docs.langchain.com/langsmith/manage-prompts ,
  https://docs.langchain.com/langsmith/prompt-commit
- PromptLayer release labels: https://www.promptlayer.com/glossary/promptlayer-label
- Braintrust prompt CI/CD: https://www.braintrust.dev/articles/how-to-build-a-prompt-ci-cd-pipeline
- OpenAI prompt management (deprecated): https://help.openai.com/en/articles/9824968-prompt-management-in-the-api-platform ,
  https://langfuse.com/resources/engineering/migrate-from-openai-prompts
- Claude API skill versions: https://platform.claude.com/docs/en/api/skills/versions.md
- Claude Managed Agents versions: https://platform.claude.com/docs/en/managed-agents/agent-setup ,
  https://platform.claude.com/cookbook/managed-agents-cma-prompt-versioning-and-rollback
- Amazon Bedrock agent versions and aliases: https://docs.aws.amazon.com/bedrock/latest/userguide/deploy-agent.html
- Microsoft Foundry agent versions and publishing: https://learn.microsoft.com/azure/foundry/agents/how-to/publish-agent ,
  https://learn.microsoft.com/azure/foundry/agents/how-to/configure-agent
- Agent Skills specification: https://agentskills.io/specification
- Claude Code plugin marketplaces: https://code.claude.com/docs/en/plugin-marketplaces
