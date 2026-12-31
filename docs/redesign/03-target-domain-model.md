# 03 · Target domain model

The entities the redesign needs, what each reuses, and how one agent record survives from a personal helper to a company
agent. `§` means the report. Names in `code` are proposals until a contract is written.

## 1. Rules behind the model

1. **Governance sits beside the definition, not inside it.** Owner, purpose, risk tier and status go in a new
   `agent_record` row keyed by the existing agent ID. The versioned spec stays as it is
   (`packages/contracts/src/agent-spec.ts:243-299`). Changing an owner therefore never changes a content hash or creates
   a version (§5.3, §6c).
2. **One ID for life.** An agent keeps its `agt_…` ID through every stage (§1 point 3, §6d).
3. **Every shared agent has a named human owner and a backup** (§5.3, §6c). The interface always shows that person (§1
   point 6).
4. **Personal agents act as the person; shared background work acts as the agent** (report, "Features where the market
   is split").
5. **Nothing that proves what happened is deleted by an ordinary action** (§5.3 "keep the audit record").

## 2. Entity diagram

```mermaid
erDiagram
    ORGANIZATION ||--o{ USER : employs
    ORGANIZATION ||--o{ WORKSPACE : contains
    ORGANIZATION ||--o{ POLICY : sets
    WORKSPACE ||--o{ TEAM : contains
    TEAM ||--o{ TEAM_MEMBER : has
    USER ||--o{ TEAM_MEMBER : joins
    USER ||--o{ ROLE_ASSIGNMENT : holds
    ROLE ||--o{ ROLE_ASSIGNMENT : grants

    USER ||--o{ AGENT : owns
    USER |o--o{ AGENT : backs_up
    TEAM |o--o{ AGENT : is_served_by
    AGENT ||--o{ AGENT_VERSION : publishes
    AGENT ||--o| JOB_DESCRIPTION : is_described_by
    AGENT ||--o| PRINCIPAL : acts_as
    AGENT ||--o{ ACCESS_GRANT : is_shared_through
    AGENT ||--o{ KPI : is_measured_by
    KPI ||--o{ KPI_READING : records

    PRINCIPAL ||--o{ CONNECTION : holds
    USER ||--o{ CONNECTION : holds
    JOB_DESCRIPTION ||--o| PERMISSION_SET : generates
    AGENT ||--o| PERMISSION_SET : is_limited_by

    AGENT_VERSION ||--o{ RUN : executes
    USER |o--o{ RUN : starts
    PRINCIPAL |o--o{ RUN : runs_as
    RUN ||--o| RUN_FACT : leaves
    RUN ||--o{ INBOX_ITEM : raises
    APPROVAL ||--o{ INBOX_ITEM : raises
    USER ||--o{ INBOX_ITEM : receives

    AGENT ||--o{ APPROVAL : needs
    AGENT_VERSION ||--o| EVIDENCE_PACK : is_proven_by
    BUDGET }o--o| AGENT : limits
    BUDGET }o--o| TEAM : limits
    BUDGET }o--o| USER : limits
    AUDIT_EVENT }o--o| AGENT : concerns
    LEGAL_HOLD ||--o{ RUN : preserves

    AGENT {
        string id PK "agt_ unchanged for life"
        string scope "personal, team or company"
        string state "see 04"
        string owner_id FK
        string backup_owner_id FK
        string purpose
        string risk_tier
        string acts_as "user or agent"
        date review_due
    }
    AGENT_VERSION {
        string agent_id PK
        int version PK
        string hash
        string author_id
        string approved_by "new"
    }
    CONNECTION {
        string id PK "con_"
        string scope "personal, shared or agent"
        string holder_id
        string status
    }
    RUN {
        string id PK "run_"
        string agent_id FK
        string user_id "on whose behalf"
        string principal_id "new, who acted"
    }
    INBOX_ITEM {
        string id PK "ibx_"
        string kind "approval, question, connection or result"
        string recipient_id FK
        string source_id "wait, approval or run"
        datetime read_at
    }
    APPROVAL {
        string id PK "apr_"
        string kind
        string subject_id
        string requested_by
        string decided_by
        string state
    }
```

## 3. Entities

"Base" says what exists now. Field lists show what matters for governance, not every column.

### People and structure

| Entity | Key fields | Base today | Change | § |
|---|---|---|---|---|
| **Organization** | name, residency policy, governance mode | None. "One install is one company" (`README.md:1812`) | Stays implicit: the install and its settings. No multi-company tenancy | §6f |
| **User** | id, email, name, role, disabled, `external_id`, `managed_by` | `packages/contracts/src/auth.ts:33-45` | Add SCIM external ID and "managed by directory" | §6c |
| **Role** | name, rights | Install roles admin and contributor (`packages/contracts/src/auth.ts:30`); workspace roles viewer to admin (`packages/contracts/src/workspace.ts:10-13`) | Add install duty `approver`, given to a user beside the role. See note 1 | §6c, §6g |
| **Team** | id, workspace, name, lead, members, `external_group_id` | `packages/contracts/src/workspace.ts:103-133` | Usable while isolation is off; linked to directory groups | §5.2, §6c |

### The agent

| Entity | Key fields | Base today | Change | § |
|---|---|---|---|---|
| **Agent** (`agent_record`) | `agent_id`, `scope`, `state`, `owner_id`, `backup_owner_id`, `team_id`, `purpose`, `risk_tier`, `acts_as`, `principal_id`, `owner_confirmed_at`, `last_reviewed_at`, `review_due`, `last_used_at`, `revision` | `agent` table (`packages/builder/src/agent-store/postgres.ts:17-24`), maintainers | New one-to-one table. Maintainers remain "who may edit". `state` describes the live agent only; a version waiting for approval is an open **Approval**, not a state | §5.3, §6c |
| **AgentVersion** | version, spec, hash, release manifest, author, `approved_by`, `approval_id`, `contributors` | `packages/builder/src/agent-store/postgres.ts:29-38`, `packages/contracts/src/release.ts:87-113` | Record author and approver separately | §6c, §6g |
| **Job description** | role name, purpose, tasks in scope, out of scope, systems, limits, escalation contact, KPIs | None | New, one page. Next priority; MVP keeps only owner and purpose | §5.3, §6b, §6f |
| **KPI / reading** | name, unit, target, direction, period; value, source, date | Scores exist (`packages/contracts/src/score.ts`) but are not outcomes | New: 3–5 per shared agent, reviewed monthly | §5.3 |
| **Access grant** | agent, grantee (everyone, team or user), granted by, expires | None (`packages/builder/src/access.ts:63-69`) | New. Right to run, never to edit | §6a |

### Rights and credentials

| Entity | Key fields | Base today | Change | § |
|---|---|---|---|---|
| **Principal** | id, agent, disabled | Service account (`apps/server/src/handlers/user.ts:256-275`) | A service account with `kind: "agent"` and an `agent_id`; exactly one per shared agent | §5.3, §6c |
| **Credential / Connection** | id, `scope`, holder, app, status, secret reference | Personal or shared (`packages/contracts/src/connection.ts:9-56`) | Add scope `agent`, held by one principal. Secrets stay sealed as today | §5.3, §6c, §6d |
| **Permission set** | agent, tier, allowed tools and actions, rule per action, generated from | Agent `permission` and `policies` in the spec; ceiling (`packages/builder/src/policy-ceiling.ts`) | No new engine. Tier + job description compile to existing rule sets | §5.3, §6c |

### Work

| Entity | Key fields | Base today | Change | § |
|---|---|---|---|---|
| **Run** | id, agent, version, `user_id`, `principal_id`, origin, status, usage | `packages/contracts/src/run.ts:317-369` | Add the acting principal, so "on behalf of" and "acted as" are both recorded | §5.3, §6c |
| **Run fact** | run, agent, version, principal, user, actions, approvals, writes, usage, times | Computed on demand, content-free (`packages/contracts/src/run-audit.ts`) | Stored at the end of each run and outlives the conversation. If a person later settles an uncertain write (`packages/agent/src/engine.ts:2452-2462`), the fact gets a new revision and an audit event | §5.3, §6c |
| **Inbox item** | `kind` (approval, question, connection, result), recipient, source, `read_at`, `closed_at` | Stored waits (`packages/contracts/src/wait.ts:36-60`) | New row per recipient. It points to its source and holds no message text | §6a |
| **Approval** | `kind` (release, access, promotion, hire, provider location), subject (empty for a hire until an agent exists), version, requester, evidence, decision, decided by | Three separate review shapes: `packages/contracts/src/change.ts`, `packages/contracts/src/toolbox-review.ts`, `packages/contracts/src/agent-spec.ts:528-543` | New row for new kinds; existing reviews appear in the queue through adapters. A hire request lives here; its agent record is created only once approved | §6c, §6f |

An action approval inside a run stays a *wait*. A governance decision is an *approval*. Both can raise an Inbox item.

### Control

| Entity | Key fields | Base today | Change | § |
|---|---|---|---|---|
| **Policy** | `kind` (ceiling, tiers, retention, locations, sensitive data, personal agents), value, revision, changed by | Platform settings (`packages/contracts/src/settings.ts`) | A `governance` section in the same settings, one page per kind | §6c, §6f |
| **Budget** | scope (organization, team, user, agent, tests), daily and monthly limit, warning level | Quotas per user and agent (`packages/contracts/src/settings.ts:58-65`) | Add team and test scopes, and per-subject overrides | §5.4, §6c |
| **Legal hold** | name, subjects, from, to, placed by, released by | None | New. A hold always beats a deletion | §6c |
| **Audit event** | seq, time, category, type, actor, principal, subject, agent, version, run, outcome, `detail` | `auth_audit` table (`packages/builder/src/audit-store/postgres.ts:10-31`) | Extended with new steps, not replaced. New types in 04 §5 | §6c |
| **Evidence pack** | agent, version, content hash, created by, created at | Facts spread over versions, reports and movements | New signed-off export; built from stored facts | §6c, §6g |

New ID prefixes to add to `packages/contracts/src/id.ts:8-59`: `apr` approval, `ibx` inbox item, `bdg` budget, `kpi`,
`hld` legal hold, `evp` evidence pack, `sct` SCIM token.

**Note 1, roles.** §6c needs an approver who did not build the agent, and §6f says the customer has a small IT team.
The smallest answer is one extra duty, `approver`, that any user can hold. Admins manage; approvers decide. An admin may
also be an approver, but never for work they contributed to. Finer admin roles wait until a customer asks.

## 4. One record from personal to company agent

Graduation changes fields on one record. It never copies the agent (§1 point 3, §6d, §7 opportunity 2).

| | Personal | Submitted | Shared |
|---|---|---|---|
| Agent ID | `agt_X` | `agt_X` | `agt_X` |
| `scope` | `personal` | `personal` until approval; the open promotion approval holds the candidate | `team` or `company` |
| `state` | `active` | `active`: the creator keeps using version 3, and its schedules keep running | `probation`, then `active` |
| Owner | Creator | Creator proposes an owner and a backup | Confirmed owner and backup |
| Acts as | The creator | The creator | The agent for background work; the user for interactive work with "my access" |
| Connections | Creator's own | Listed, none carried over | Re-authorized as agent access, approved by Admin |
| Risk tier | Read-only | Proposed | Approved |
| Versions | 1, 2, 3 | 4 is the cleaned candidate; it cannot run outside tests | 4 is approved; history stays |
| Runs, chats | Creator's | Creator's | Creator's old chats stay private to them |
| Memory | Creator's | Not copied | Starts empty and off (§6g) |
| Test cases | – | Drafted from chats the creator picked, after redaction | Stored with the agent |
| Audit | Events 1…n | Continues | Continues, same subject |

**What must be stripped before others can see it** (§7: "data and permissions must be stripped before sharing"):

- personal connections and personal secrets named by tools;
- references to private toolboxes and knowledge bases the new audience cannot read;
- memory entries, files and conversation text;
- names, addresses and other personal data in the prompt and test cases, found by the sensitive-data rules and confirmed
  by the creator;
- earlier versions, whose prompts may hold personal text. They stay on the record but are visible only to the creator
  and approvers. The shared audience sees history from the first approved version.

The last point is the one real cost of "one record": history exists, but part of it needs restricted visibility.

## 5. How existing data maps

| Existing data | Becomes | Risk |
|---|---|---|
| Agent with a published version | `scope: company`, `state: active`, owner proposed, `owner_confirmed_at` empty | Nothing stops working. Admin sees a "confirm owner" list |
| Live versions published before approvals existed | Marked "approved before governance"; Admin confirms each one | Otherwise step 3.4 would stop every agent at once |
| Versions with no frozen release | Marked "must be republished" | They follow live labels (`README.md:730-731`), so approving one proves nothing |
| Agent with only a draft | `state: configuring` | None: only maintainers can run it today (`packages/builder/src/admission.ts:52-56`) |
| Owner | First maintainer in stored order who is an enabled person, else empty | The guess can be wrong, so it is shown as unconfirmed |
| Who may run | One "everyone" grant per agent | Keeps today's behavior exactly |
| `acts_as` | `user` for every existing agent | Triggers keep their run-as account until an owner switches them |
| Quotas in settings | Default budgets for users and agents | Same numbers, same enforcement point |
| Agents already deleted | Cannot be recovered | Their removal events remain (`packages/builder/src/agent-definitions.ts:306`) |
