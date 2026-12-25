# Proposal: Registry v2, versioned skills, prompts, policies and agents

Status: historical proposal (2026-12-19) with decisions, not an API specification. At `560ec13`, versioned registry
parts include guardrails as well as skills, prompts and policies; agents and versioned items have drafts, immutable
versions and labels, and runs record pins. Saved agent test cases and registry label gates exist. The
[contracts](../../packages/contracts/src/api.ts) and [current release model](../../README.md#versions-and-history)
take precedence over the baseline, sketches and phase names below. For toolbox lifecycle see [Toolbox v2](toolbox-v2.md).

## Original summary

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

## 1. Original baseline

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

Applies to registry kinds `skill`, `prompt` and `policy`, and to agents. `mcp` items stay outside the version model
(see 4.8): they are never versioned, hashed, labelled or exported; their save path, routes and review baselines stay
as they are, until Toolbox v2 phase 6 (`agent_playground-j9g.6`) moves MCP servers into toolboxes and removes the
kind.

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

The formats are fixed here so export and import can be built against one shape. They follow the same conventions as
`toolbox-v2.md` §4.7: human-readable YAML and Markdown for pull-request review and diffs, every object strict (unknown
keys are refused), `version`/`xone-id` are round-trip metadata that import ignores, and import only creates or updates a
draft: it never publishes, moves a label or edits another item. Manifests carry no credentials or secret values.

**Scope.** Only registry kinds `skill`, `prompt` and `policy`, plus agents, have manifests. `mcp` items are never
versioned, hashed, labelled or exported; their save path, routes and review baselines stay as they are, because
Toolbox v2 phase 6 (`agent_playground-j9g.6`) moves MCP servers into toolboxes and removes the kind. Export and import
refuse `mcp` items.

#### Identity on export and import

- Manifests key every item and every reference by `name`, never by registry ID. Names are unique per kind ignoring
  case for registry items and unique ignoring case for agents; that uniqueness is the import key.
- In the target install, an import with an explicit target item ID (and expected draft revision) updates that item.
  Otherwise it looks up an item of the same kind with the same `name` (case-insensitive): found, it replaces that
  item's draft and keeps its local ID; not found, it creates the item with a new `Id.create(kind)` prefixed UUIDv7. An
  incoming `xone-id` is provenance only and is never used to match, overwrite or choose an ID.
- Every reference in an agent manifest (`skill`, `prompt`, `policy`, subagent `agent`, toolbox `toolbox`, `provider`)
  resolves by name in the target install at import time to that install's ID. A missing name is a validation error at
  the ref's path; import never creates or renames referenced items.
- Importing a skill preserves attached file names and bytes, while server-owned metadata (`Id.File`, size, extracted
  text and `uploadedAt`) is regenerated locally through the same extraction check as an upload.

#### Skill: Agent Skills folder with `SKILL.md`

A skill is one folder named after the item, with `SKILL.md` at its root and attached files beside it:

```markdown
---
name: leave-policy
description: Answers questions about employee leave and time off.
metadata:
  version: "3"
  category: hr
  xone-id: skl_0195a0f2-7c00-7000-8000-000000000001
---
# Leave policy

...
```

| Manifest field / location  | Stored field                            | Mapping                                                                                                                               |
| -------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                     | head `name`                             | Required; matches the registry name regex; the import key.                                                                            |
| `description`              | head `description`, version snapshot    | Required by Agent Skills; snapshotted in the version because the model reads it to decide when to load the skill (4.1).                |
| `metadata.version`         | exported version number                 | Decimal string (`"3"`) because Agent Skills metadata values are strings; omitted when exporting the draft; ignored on import.          |
| `metadata.category`        | head `category`                         | Defaults to `common` when absent on import, so external Agent Skills folders need no Yellow Duck metadata.                                   |
| `metadata.xone-id`         | head `id`                               | Export provenance only; never an import key (see Identity).                                                                           |
| Markdown body              | version `spec.body`                     | Everything after the closing frontmatter `---`, preserved byte-for-byte.                                                               |
| files beside `SKILL.md`    | version `spec.files`                    | Original file `name` and bytes, flat beside `SKILL.md`; duplicate names case-insensitively refused; `SKILL.md` itself is reserved.    |

Import accepts any spec-valid Agent Skills folder (or zip of one): standard frontmatter keys outside this mapping are
ignored rather than stored, and `metadata.version`/`metadata.xone-id` are optional. Export emits a folder/zip
`<name>/SKILL.md` plus the attached files, with `metadata.version` present for a published version export.

#### Prompt: one Markdown file

A prompt is one `.md` file whose YAML frontmatter uses the same keys and mapping as `SKILL.md` (`name`, `description`,
`metadata.version`, `metadata.category`, `metadata.xone-id`) and whose body maps to `PromptSpec.body` (non-empty). It
has no attached files. Export writes the body byte-for-byte after the closing `---`; import requires a non-empty body
and ignores `metadata.version`, defaulting `metadata.category` to `common`.

```markdown
---
name: system-rules
description: Shared instructions for all support agents.
metadata:
  version: "5"
  category: support
  xone-id: prm_0195a0f2-7c00-7000-8000-000000000002
---
You are a helpful support agent. ...
```

#### Policy: YAML with `apiVersion: xone.dev/policy/v1`

```yaml
apiVersion: xone.dev/policy/v1
name: spend-approval
description: Ask before spending money.
category: finance
version: 3 # exported version; omitted for a draft, ignored on import
xone-id: pol_0195a0f2-7c00-7000-8000-000000000003 # provenance only
rules:
  payment_*:
    "*": ask
    "receipt*.md": allow
  read_file: allow
noRemember:
  - payment_create
```

| Field                             | Stored field / rule                                                               |
| --------------------------------- | --------------------------------------------------------------------------------- |
| `apiVersion`                      | Literal `xone.dev/policy/v1`; any other value is refused.                         |
| `name`, `description`, `category` | Head fields; same name rules and `common` category default as a registry item.   |
| `version` (optional)              | Exported integer version; omitted for a draft, ignored on import.                 |
| `xone-id` (optional)              | Head `id`; provenance only, ignored for identity.                                 |
| `rules`                           | `spec.rules` (`Permission.Ruleset`), required; keyed by tool name or `*`.         |
| `noRemember`                      | `spec.noRemember`, default `[]`; tools whose `always` reply is never saved.       |

#### Agent: YAML with `apiVersion: xone.dev/agent/v1`

Every skill, prompt, policy and subagent reference is written by name plus exactly one selector, `label` or `version`.
An exported bare-ID reference (old form) becomes `{ <kind>: <name>, label: production }`. Toolbox references keep the
`ToolboxRef` shape except `toolbox` is the toolbox `name` and its version selector stays a semver/range/channel from
`toolbox-v2.md`; `McpRef`s are refused, matching `AgentSpec.Input`. `provider`, when set, is the Studio-managed
provider `name` rather than its ID.

```yaml
apiVersion: xone.dev/agent/v1
name: travel-planner
description: Plans trips and books within policy.
category: travel
version: 4 # exported version; omitted for a draft, ignored on import
xone-id: agt_0195a0f2-7c00-7000-8000-000000000004 # provenance only
mode: primary
provider: openai-default
model: gpt-5
prompt: |
  You are the travel planner.
prompts:
  - { prompt: system-rules, label: production }
skills:
  - { skill: leave-policy, label: production }
policies:
  - { policy: spend-approval, version: 7 }
subagents:
  - { agent: booking, label: production }
tools:
  - toolbox: orders
    version: ^1.4
    tools: [get_order]
    discover: false
    auth: { orders_key: shared }
permission:
  payment_*: ask
memory:
  scope: user_agent
limits:
  maxSteps: 12
lock:
  - { kind: skill, name: leave-policy, label: production, version: 3, hash: 9f2c... }
  - { kind: prompt, name: system-rules, label: production, version: 2, hash: 1a7b... }
  - { kind: policy, name: spend-approval, version: 7, hash: c4d8... }
  - { kind: agent, name: booking, label: production, version: 2, hash: 7e01... }
```

Rules:

- `apiVersion` is the literal `xone.dev/agent/v1`; `name`, `description`, `category`, optional `version` and `xone-id`
  follow the Policy mapping. All other `AgentSpec.Info` fields keep their stored shapes and defaults (`mode`, `prompt`,
  `permission`, `memory`, `limits`, `model`), except the references above.
- `prompts`, `skills`, `policies`, `subagents` and `tools` keep their order. A ref carries exactly one of `label`
  (matching the `Category` regex) or `version` (integer >= 1). On import every ref must resolve in the target install:
  the named item exists for its kind, a named label exists on it, and a pinned version exists. Otherwise import refuses
  with an error at the ref's path. A labelled ref exported from a bare ID is written with `label: production`.
- `lock` is optional and is never stored in the draft. It holds one resolved pin per reference above, matched by
  `kind` + `name`: `kind` is `skill`, `prompt`, `policy` or `agent` (for a subagent); `name` is the target item name;
  `label` is present only when the ref resolved through a label; `version` is the resolved integer version; and `hash`
  is the lowercase hex SHA-256 content hash of that version (`builder/src/hash.ts`), the same shape as `PartPin` (4.4)
  with `name` in place of the untransportable `id`. Export adds `lock` only when requested, resolving each ref against
  the source install's labels/versions as of the export; if any ref cannot resolve, export fails listing it. Import
  ignores `lock` by default; a locked import (`locked=true`, mirrored by the CLI) requires every ref to resolve to the
  locked version with matching hash and refuses on missing versions, hash mismatch or label drift, so a reproducible
  export cannot silently pick up different text.

Routes: `GET /api/registry/:id/export?version=` returns the manifest (or skill folder/zip) for a `skill`, `prompt` or
`policy`; `version` omitted exports the current draft, and `version=<n>` exports that published version. Its agent
equivalent `GET /api/agents/:id/export?version=` accepts `lock=true` to include the lock. `POST
/api/registry/import` and `POST /api/agents/import` accept their format and create or update a draft, never publish or
move labels; an optional explicit target ID overrides the name lookup, the expected draft revision guards the write, and
`locked=true` asks for lock verification on an agent import. `mcp` items have no export or import route.

The CLI proposed in `toolbox-v2.md` §4.7 grows `xone skill|prompt|policy|agent validate|diff|push|pull`, so a team
can keep parts in git and push drafts from CI with a bearer token. Promotion stays in Studio or an explicit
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
| `GET /api/registry/:id/export`, `POST /api/registry/import`                                           | Manifest in and out for skill, prompt, policy (`mcp` excluded)                                        |
| `GET /api/agents/:id/export`, `POST /api/agents/import`                                               | Agent manifest in and out, with optional lock                                                         |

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
