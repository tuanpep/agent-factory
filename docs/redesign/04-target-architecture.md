# 04 · Target architecture

Surfaces, modules, enforcement points, audit and the runtime approval flow. It evolves the current code: no service is
split out and no package is rewritten. `§` means the report.

## 1. System context

```mermaid
flowchart LR
    employee([Employee])
    lead([Team lead])
    builder([Citizen builder / pro developer])
    admin([IT / security admin])

    subgraph yd[Yellow Duck, self-hosted]
        chat[Chat]
        subgraph studioapp[Studio app]
            studio[Studio: build, test, submit]
            console[Admin Console: role-gated area]
        end
        api[Server API]
        db[(PostgreSQL)]
        files[(Object storage)]
    end

    idp[Identity provider: SSO and SCIM]
    models[Approved model providers, each with a location]
    apps[Company systems and MCP servers]
    siem[Security tools]
    outside[MCP and A2A clients]

    employee --> chat
    lead --> chat
    builder --> studio
    admin --> console
    chat --> api
    studio --> api
    console --> api
    api --> db
    api --> files
    idp --> api
    api --> models
    api --> apps
    api --> siem
    outside --> api
```

**Surfaces** (§1, §5.2):

| Surface | Who | Holds | Never holds |
|---|---|---|---|
| Chat | Employees, team leads | Assistant, directory, Inbox, own agents, own memory, team view | Technical configuration, company rules |
| Studio | Citizen builders, pro developers | Build, test, submit, debug, quality reviews | Users, company limits, final approval of shared agents |
| Admin Console | IT and security admins, approvers | Registry, approvals, identity, policy, spend, audit, shutdown | Building agents |

The team lead works in Chat and never needs Studio (§5.2). The Admin Console is an `/admin` area of the Studio app, not
a third app (§1 point 4); see [ADR 002](06-adrs/002-admin-console-placement.md).

## 2. Modules

New modules are named here; everything else exists. The dependency rule in `AGENTS.md` still holds.

```mermaid
flowchart TB
    subgraph sites[Sites: contracts and ui only]
        chatapp[apps/chat]
        studioweb[apps/studio]
        adminweb["apps/studio /admin (new area)"]
    end
    subgraph server[apps/server]
        routes[Route policy and handlers]
        scim["scim endpoint (new)"]
        exporter["audit delivery (new)"]
    end
    subgraph builderpkg[packages/builder]
        records["agent-records (new)"]
        approvals["approvals (new)"]
        inbox["inbox (new)"]
        governance["governance: tiers, locations, sensitive data (new)"]
        retention["retention and holds (new)"]
        admission[admission]
        releases[agent-releases, agent-changes]
        connections[connections]
        auditmod[audit]
    end
    subgraph agentpkg[packages/agent]
        engine[engine, loop]
        permission[permission, wait, guardrail]
        store[(run store)]
    end
    contracts[packages/contracts]

    chatapp --> routes
    studioweb --> routes
    adminweb --> routes
    routes --> admission
    routes --> approvals
    routes --> inbox
    scim --> records
    exporter --> auditmod
    admission --> records
    admission --> governance
    releases --> approvals
    approvals --> records
    connections --> records
    records --> auditmod
    approvals --> auditmod
    admission --> engine
    engine --> permission
    engine --> store
    retention --> store
    inbox --> store
    builderpkg --> contracts
    agentpkg --> contracts
```

| New module | Job | Why there |
|---|---|---|
| `packages/builder/src/agent-records.ts` | Owner, purpose, tier, state, principal, grants | Shared by admission, releases, connections and triggers |
| `packages/builder/src/approvals.ts` | One queue, separation of duties, decisions | Replaces three separate self-approval checks, and one route that has none, with one rule |
| `packages/builder/src/inbox.ts` | Who should see what; read state | Joins waits, approvals and results |
| `packages/builder/src/governance.ts` | Compiles tiers, locations and data rules into existing permission and guardrail inputs | Keeps the engine unaware of policy names |
| `packages/builder/src/retention.ts` | Applies one policy to every store; honors holds | Retention code is scattered today (01 §3) |
| `packages/builder/src/evidence-pack.ts` | Builds the export | `packages/builder/src/evidence.ts` is taken: it checks citation access |

Each new store follows the existing pattern: a port, a memory adapter and a PostgreSQL adapter with its own `STEPS`.
`packages/agent` must not import `packages/builder`, so status checks inside a run reach the engine through the host.
One such check already runs for each tool call (`packages/builder/src/run-host.ts:51-71`), and it is the natural home for
"is this agent suspended?".

## 3. Agent lifecycle

```mermaid
stateDiagram-v2
    [*] --> configuring: builder starts, or a hire request is approved
    [*] --> personal: employee creates own agent
    configuring --> probation: release approved by someone who did not build it
    probation --> active: evidence meets the bar
    probation --> configuring: evidence fails
    personal --> probation: promotion approved
    personal --> offboarded: creator deletes or leaves
    active --> paused: owner pauses
    paused --> active: owner resumes
    probation --> suspended: Admin suspends
    active --> suspended: Admin suspends
    paused --> suspended: Admin suspends
    suspended --> active: Admin lifts, if it was active or paused
    suspended --> probation: Admin lifts, if it was on probation
    active --> offboarding: end of need or no owner
    suspended --> offboarding: Admin shuts down
    offboarding --> offboarded: credentials revoked, work reassigned
    offboarded --> [*]
```

`personal` is drawn as a state for clarity. In data it is `scope: personal` with `state: active` (03 §4).

**State describes the live agent; approvals describe what is waiting.** Two cases follow from this:

- **A hire request** is an approval item, not an agent. Its record and ID are created, in `configuring`, once Admin
  approves. A rejected request leaves no empty agent behind.
- **A candidate version**, for a promotion or an update, never changes the state. The personal agent stays `active` and
  its schedules keep running until approval. A rejection changes nothing.

| State | New runs | Runs in progress | Triggers, keys, MCP, A2A | Who changes it |
|---|---|---|---|---|
| configuring | Maintainers, draft only | – | Refused | Builder |
| probation | Granted people | – | Allowed; every write asks | Approver |
| active | Granted people | – | Allowed by tier | Approver |
| paused | Refused with a plain reason | Finish | Held | Owner, backup, admin |
| suspended | Refused | Stopped before the next step | Refused | Admin |
| offboarded | Refused | Stopped | Revoked | Admin |

At launch the hire flow and probation evidence do not exist yet (both Next, 6.2 and 6.3). Until then agents go from
`configuring` to `active` through a release approval, and because every write already needs a person (§6g), an active
launch agent has the same limits probation will later impose.

## 4. Where rules are enforced

| # | Point | Rule | Code today | Change | § |
|---|---|---|---|---|---|
| E1 | HTTP route | Role and recent sign-in | `apps/server/src/auth/policy.ts` | Add the `approver` duty (2.3) and new routes | §6c |
| E2 | Run admission | Agent state, access grant, scope, and **is the resolved version approved?** | `packages/builder/src/admission.ts:41-57`, `packages/builder/src/admission.ts:94` | Add state and grant checks inside `requireRunRights`. Check the version after `selectAgent`, so `latest`, an exact version and a version pinned to a chat are all covered. Maintainers may still test their own | §6a, §6c |
| E3 | Every tool call, child runs included | Is this agent, and the version it runs, still allowed to act? Is this approver still allowed? | `packages/builder/src/run-host.ts:51-71` (`authorizeCall`) | Add agent state, and accept owner and backup as approvers. Admission does not see child runs, so this check catches them | §6b, §6c |
| E4 | Between steps | Suspended? Over budget? | `packages/agent/src/loop.ts:935-937` | Add the state check beside the quota check, so a suspended agent makes no further model call | §6c |
| E5 | Tool call | Tier: allow, ask or deny | `packages/agent/src/permission/policy.ts:97-99` | Tier rules join the ceiling; the strictest wins | §1, §6g |
| E6 | Credential use | Personal, shared or agent connection | `packages/builder/src/connections.ts:546-626` | Resolve `agent` scope by principal; refuse others | §5.3 |
| E7 | Every exit: model and processor calls, tool calls, channels, webhooks, audit push, telemetry | Is this location approved for this agent? | `packages/builder/src/provider-switch.ts` checks switches only | Check every provider, embedding, reranker, OCR and judge call, and every other exit against its stated location | §6g |
| E8 | Input, tool result, output, memory, upload | Sensitive-data rules | `packages/agent/src/guardrail.ts:141-229` | Default policy; add uploads | §6c |
| E9 | Publish and promote | Separation of duties and evidence | `packages/builder/src/agent-releases.ts:226-339` | One `approvals` check on all four review routes and on publishing. E2 is the backstop | §6c, §6g |
| E10 | Deletion | Legal hold, then retention | `packages/agent/src/store/postgres.ts:531-541` | Ask `retention` first | §6c |

A release is frozen when published, but stricter platform rules still apply to it (`README.md:724-726`). Tightening a
tier therefore takes effect on live agents at once, and loosening needs a new release.

## 5. Audit and retention

**One stream.** Add categories and types to the existing append-only store. New types: `agent.version_published`,
`agent.promoted`, `agent.release_approved`, `agent.release_rejected`, `agent.draft_saved`, `agent.owner_changed`,
`agent.state_changed`, `agent.tier_changed`, `agent.access_granted`, `agent.access_revoked`, `run.finished`,
`action.approved`, `action.executed`, `action.settled`, `retention.applied`, `hold.placed`, `hold.released`, `scim.user_changed`,
`audit.exported`. Every event names the actor and, when an agent acted, its principal. No event carries content.

```mermaid
flowchart LR
    actions[Sign-ins, configuration, approvals, state changes] --> stream[(Audit stream)]
    run[Run ends] --> fact[(Run fact, no content)]
    fact --> stream
    stream --> page[Admin: search and export]
    stream --> outbox[(Delivery outbox)]
    outbox --> siem[Security tools]
    content[(Chats, files, memory)] --> clock{Retention due?}
    clock -- no --> content
    clock -- yes --> hold{Legal hold?}
    hold -- yes --> content
    hold -- no --> purge[Delete content]
    purge --> stream
```

| Data | Default proposal | Who may delete earlier | § |
|---|---|---|---|
| Conversations and run content | Admin must choose at setup; no silent "forever" | The user, unless held | §6c |
| Files | Same policy page; today unset means forever | The user, unless held | §6c |
| Memory | Personal: kept until deleted. Shared agents: off | The user | §6g |
| Run facts and audit events | Longer than content; never shorter than the hold | Nobody through the product | §5.3, §6c |
| Agent versions, approvals, evidence | As audit | Nobody through the product | §5.3 |

Actual periods depend on sector and country, which are open (07, Q1). When a user deletes a chat under hold, it
disappears from their view and the content is kept for the holder of the hold only.

**Backups are outside the product's reach.** Deleted content stays in the customer's own backups until those expire, so
the policy page must say so and ask for the backup period. After a restore, deletions made since that backup are applied
again before the system opens to users. The list of deletions must therefore be kept outside the backup, for example in
the exported audit stream.

**Export.** Two routes: a paged pull (JSON Lines with a cursor), and a push to security tools through an outbox with
retries. Signing reuses `packages/builder/src/webhook-signature.ts`. Delivery is at least once, so each event keeps its
sequence number.

## 6. Risk tiers and approval at run time

Three tiers, chosen by Admin per agent (§1 point 9, §6c). Tool risk labels decide each call
(`packages/contracts/src/toolbox.ts:10`).

| Tier | Read | Write | Destructive | Background work |
|---|---|---|---|---|
| **1 · Read-only** | Allowed | Denied | Denied | Allowed |
| **2 · Assisted** | Allowed | Asks a person | Denied | Allowed; writes wait in the Inbox |
| **3 · Sensitive** | Allowed | Asks the owner or backup | Asks the owner or backup | Same, one call at a time |

- **At launch no tier writes without a person** (§6g). Earned autonomy later turns single, reversible actions in tier 2
  from "asks" to "allowed", on evidence and one at a time (§7 opportunity 3).
- The engine decides on a tool's declared *effect*, and treats a write as needing approval even when a toolbox gives it a
  lower risk (`README.md:2516-2518`). Tiers keep that: the stricter of effect and risk counts.
- A saved "always" cannot cover a write while the launch rule holds. Existing saved rules stop applying to writes.

```mermaid
sequenceDiagram
    participant T as Trigger or person
    participant A as Admission
    participant E as Engine
    participant G as Tier and ceiling
    participant I as Inbox
    participant P as Owner or requester
    participant S as Company system

    T->>A: start agent
    A->>A: state, access, budget
    A->>E: run as user or agent
    E->>G: tool call with risk and effect
    alt read allowed
        G-->>E: allow
        E->>S: read
    else write
        G-->>E: ask
        E->>I: context, evidence, suggested decision
        I->>P: item in Inbox and in thread
        alt approve
            P-->>E: approve
            E->>S: write with the run's credential
        else change this
            P-->>E: edited call or instruction
            E->>G: check again
        else reject or no answer in time
            P-->>E: reject or expire
            E-->>T: explain and stop that action
        end
    end
    E->>I: result
```

**Who answers.** Today only the run's user or an admin can (`packages/agent/src/engine.ts:2465-2468`). The target adds a
list of answerers to each wait: the person the run is for, or, when the agent acts as itself, the owner and backup.
Admins stay as a recorded fallback.

**How long it waits.** Ten minutes and an instant "no" for unattended runs
(`packages/contracts/src/settings.ts:279-289`) make an Inbox useless. For agents with an owner, background requests wait
up to a set period, 24 hours proposed. A run also takes one of the server's run places when it starts and gives it back
when it ends (`packages/agent/src/engine.ts:443-453`, `packages/agent/src/engine.ts:1349`), so long waits could fill the
limit. Step 4.2 must free the place while a run waits.

**Batching** (§5.4) groups similar waiting calls from one run in the Inbox. Each still gets its own recorded decision.

## 7. Graduation from personal to company

```mermaid
flowchart TB
    c1[Creator picks Share more widely in Chat] --> c2[Choose audience, owner, backup and example chats]
    c2 --> s1[Platform cleans: drops own connections, private references and memory; flags personal data]
    s1 --> c3{Creator confirms the cleaned version}
    c3 -- no --> c2
    c3 -- yes --> b1[Studio: same agent ID, new candidate version]
    b1 --> b2[Tests from example chats, agent access requested, tier proposed]
    b2 --> r1{Admin approves: not a contributor, evidence complete}
    r1 -- change --> b1
    r1 -- reject --> p1[Stays personal and keeps working]
    r1 -- yes --> f1[Scope becomes team or company; agent identity activated; budget set]
    f1 --> f2[Probation, then active]
    f2 --> f3[Listed in the Chat directory with its owner]
```

A share inside the creator's own small team, where everyone uses their own access, stays in Chat and skips Studio
(§5.2 question 5; report, "Personal agents shareable from Chat? Small team only").

## 8. What a regulated customer can check

| Need | Answer in this design |
|---|---|
| SSO, SCIM | Existing sign-in, plus a directory endpoint that disables leavers and hands their agents to the backup owner, or pauses them |
| RBAC | Admin, approver, builder and user, with per-agent access |
| Audit | One append-only stream, exportable and pushed out |
| Retention and hold | One policy page; hold beats deletion |
| Residency | Every processor and every other exit has a location and an approval, including a customer-hosted model |
| DLP | A default policy at input, tool result, output, memory and upload |
| Accountability | Named owner and backup, separate approver, evidence pack per version |

No independent security certification was found (§6g), and this plan does not create one.
