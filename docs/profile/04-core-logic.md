# Core logic

## 1. Submit a task and follow its run

This is the main Chat flow: the user can leave the page without stopping the work. [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:85-129; apps/server/src/handlers/run.ts:15-39; apps/server/src/handlers/run.ts:46-62]

```mermaid
sequenceDiagram
  participant C as Chat
  participant A as HTTP API
  participant E as Engine
  participant P as PostgreSQL
  C->>A: Submit task (agent or session)
  A->>E: Start run
  E->>P: Renew lease and store run
  A-->>C: 201 with run ID
  C->>A: Follow events from last sequence
  E->>P: Append events and checkpoints
  A-->>C: Replay stored events, then follow live
  E->>P: Record outcome and final event
  A-->>C: Send final event and close
```

- **Trigger:** Chat sends a task with an optional agent or a session ID; HTTP validates the body and starts the run without waiting for completion. [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:115-129; apps/server/src/handlers/run.ts:15-28]
- **Rules:** A session fixes the agent ID, reuses prior conversation without the old system prompt, and permits only one running continuation. The store compares the expected prior run when advancing the session pointer; the first task names a session still using the default title. [confirmed: packages/agent/src/engine.ts:239-282; packages/agent/src/store/postgres.ts:76-88]
- **Rules:** Without a session or explicit agent, the builder prefers the configured default among runnable agents that are not subagent-only, then falls back to the first such agent. A fresh install has no agents. [confirmed: packages/agent/src/engine.ts:239-246; packages/builder/src/builder.ts:95-113; README.md:65-68]
- **Rules:** Each step asks the model for a reply. A final reply completes even if token use is over budget; a reply proposing tools can stop on budget before further execution. Identical tool-call steps trigger a nudge at the configured repeat limit and a stop at twice it. [confirmed: packages/agent/src/loop.ts:85-109; packages/agent/src/loop.ts:199-227; packages/agent/src/loop.ts:405-430]
- **State and side effects:** Durable events are appended before notification and get a per-run sequence. Live-only deltas have no sequence or replay. SSE reads `after` before `Last-Event-ID`, then follows live events and stops on completion or disconnect. PostgreSQL records the outcome and final event in one transaction. [confirmed: packages/agent/src/engine.ts:104-130; packages/agent/src/engine.ts:398-413; apps/server/src/handlers/run.ts:34-62; packages/agent/src/store/postgres.ts:90-106; packages/agent/src/store/postgres.ts:190-200]
- **Process boundary:** Shared PostgreSQL enables replay on another server process, not live following there. Live listeners, cancellation and pending approval replies depend on the owning process's in-memory state. Takeover changes the owner; it does not route requests to it. [confirmed: apps/server/src/handlers/run.ts:46-62; packages/agent/src/engine.ts:398-429; packages/agent/src/engine.ts:450-464; packages/agent/src/permission.ts:153-170]
- **On failure:** A missing session is 404; an unknown/unavailable agent, session mismatch or competing continuation yields 400. If the stream drops before completion, Chat retries; cancellation explicitly aborts the active run rather than merely disconnecting. [confirmed: apps/server/src/handlers/run.ts:15-42; apps/chat/modules/agent/lib/use-agent-runs.ts:44-70; packages/agent/src/engine.ts:425-429]
- **Change here:** Chat's `use-agent-runs.ts`, the run handler, or the engine and loop, depending on which boundary owns the change. [confirmed: apps/chat/modules/agent/lib/use-agent-runs.ts:115-129; apps/server/src/handlers/run.ts:9-43; packages/agent/src/engine.ts:224-272; packages/agent/src/loop.ts:67-109]

## 2. Approve and execute a tool call

This gate determines whether model output becomes a real action. [confirmed: packages/agent/src/loop.ts:324-365]

```mermaid
sequenceDiagram
  participant M as Model
  participant E as Loop
  participant G as Permission gate
  participant C as Chat reviewer
  participant T as Tool
  M->>E: Proposed call
  E->>E: Parse arguments and resolve resources
  E->>G: Evaluate tool and resources
  opt Approval required
    G-->>C: Publish pending request
    C->>G: Reply via API
  end
  opt Allowed
    E->>T: Execute
    T-->>E: Result
  end
  E->>E: Publish outcome and checkpoint result
```

- **Trigger and rules:** The loop records the proposed call, validates its arguments, then checks permission. The tool-specific rule beats `*`; the last matching resource pattern wins and no match means `ask`. The strictest decision across touched resources wins. A saved approval can only lift `ask` and never overrides `deny`. [confirmed: packages/agent/src/loop.ts:324-365; packages/agent/src/permission/policy.ts:5-55]
- **Rules:** `once` approves this call; `always` covers the same tool and resources for this run, and `always` with `remember` can save an agent-scoped rule. `noRemember` prevents an `always` reply from creating new grants; the gate still evaluates existing saved approvals. It registers a pending request before publishing it. [confirmed: packages/agent/src/permission.ts:44-68; packages/agent/src/permission.ts:72-141]
- **State and side effects:** Adjacent approved read-only calls can overlap; other calls wait for that batch and results are recorded in call order. The loop publishes tool results and checkpoints them. An allowed `task` call can start a child within the depth cap; parent rules constrain it and a failed child becomes a tool error. [confirmed: packages/agent/src/loop.ts:281-307; packages/agent/src/loop.ts:384-402; packages/agent/src/engine.ts:162-210; packages/agent/src/engine.ts:294-313]
- **On failure:** Invalid arguments or a denial yield tool errors without execution. Rejection or timeout skips execution; cancellation releases pending requests and drops run grants. Replies to an already-settled request return 404. [confirmed: packages/agent/src/loop.ts:333-357; packages/agent/src/permission.ts:79-120; packages/agent/src/permission.ts:153-170; apps/server/src/handlers/permission.ts:18-24]
- **Change here:** `loop.ts` for scheduling tools, `permission.ts` for approval state, and `permission/policy.ts` for decision rules. [confirmed: packages/agent/src/loop.ts:281-365; packages/agent/src/permission.ts:36-170; packages/agent/src/permission/policy.ts:5-55]

## 3. Recover interrupted runs

Process failure is distinct from browser disconnect: recovery can continue the stored run from a checkpoint. [confirmed: apps/server/src/handlers/run.ts:46-62; packages/agent/src/engine.ts:445-480]

```mermaid
sequenceDiagram
  participant S as Server sweep
  participant E as Engine
  participant P as PostgreSQL
  S->>E: Recover at startup and on a timer
  E->>P: Renew lease and find expired owners
  E->>P: Read checkpoint and compare-and-swap owner
  alt Eligible and claimed
    E->>P: Record resume and continue with same run ID
  else Claimed but ineligible
    E->>P: Finish as interrupted
  end
```

- **Trigger and rules:** Startup and periodic sweeps look for running rows with stale owners. A separate timer renews the process lease. The sweep reads state before claiming; only a successful owner compare-and-swap proceeds. [confirmed: apps/server/src/main.ts:42-59; apps/server/src/lease.ts:10-15; packages/agent/src/engine.ts:445-458; packages/agent/src/store/postgres.ts:126-141]
- **State and side effects:** Resumption requires an eligible top-level run, a checkpoint, resume enabled, an available current agent and remaining resume attempts. Recovery keeps the run ID and checkpoint counters, publishes `run.resumed`, and gives unanswered calls an interrupted result rather than directly rerunning them. [confirmed: packages/agent/src/engine.ts:453-464; packages/agent/src/loop.ts:136-165]
- **On failure:** Ineligible claimed runs end as `interrupted`. Failed sweeps log and retry on the next interval; the engine also retries outcomes it could not persist. A side effect that happened before its result checkpoint may need reconciliation; resumption is not an exactly-once guarantee. [confirmed: packages/agent/src/engine.ts:344-357; packages/agent/src/engine.ts:445-480; apps/server/src/main.ts:48-58; packages/agent/src/loop.ts:384-402] [assumed: tool side effects and result checkpoints are separate operations]
- **Change here:** `main.ts` and `lease.ts` for scheduling, `engine.ts` for eligibility, `store/postgres.ts` for ownership, and `loop.ts` for checkpoint reconstruction. [confirmed: apps/server/src/main.ts:42-59; apps/server/src/lease.ts:10-15; packages/agent/src/engine.ts:445-480; packages/agent/src/store/postgres.ts:126-141; packages/agent/src/loop.ts:136-165]

## 4. Save agent and registry configuration

Studio changes what future runs can do without shipping engine code. [confirmed: apps/studio/modules/agents/agent-editor.tsx:61-105; packages/builder/src/builder.ts:265-286; packages/builder/src/builder.ts:369-378]

```mermaid
sequenceDiagram
  participant S as Studio
  participant A as HTTP API
  participant B as Builder
  participant P as Configuration store
  S->>A: Create or update agent, item, or ceiling
  A->>B: Pass validated input
  B->>B: Validate rules and references
  B->>P: Persist accepted change
  B->>B: Recompile and publish agents that compile
  A-->>S: Return saved state or errors
```

- **Trigger:** Studio forms translate drafts into contract input and the HTTP handlers validate against the route schema. The builder loads stored specs and items and compiles usable agents at startup. [confirmed: apps/studio/modules/agents/agent-form.ts:61-103; apps/studio/modules/registry/item-form.ts:61-93; apps/server/src/handlers/agent.ts:10-33; apps/server/src/handlers/registry.ts:11-40; packages/builder/src/builder.ts:95-115]
- **Rules:** Agent names are unique ignoring case; the candidate and its direct delegators must compile before an agent save. Registry names are unique within kind ignoring case; kind cannot change, MCP prefixes are unique and immutable, and MCP must connect before item persistence. Deletion is blocked for a referenced subagent, a used registry item or an active ceiling. [confirmed: packages/builder/src/builder.ts:131-140; packages/builder/src/builder.ts:160-178; packages/builder/src/builder.ts:265-335]
- **Rules and state:** A ceiling must name an existing policy or be `null` to use config. Compilation combines referenced policies, agent rules and the ceiling, as well as prompts, skills and tool definitions. After a save, the builder publishes specs that compile and keeps diagnostic errors visible in Studio. [confirmed: packages/builder/src/builder.ts:119-127; packages/builder/src/builder.ts:242-251; packages/builder/src/builder.ts:355-378; packages/agent/src/agent-spec.ts:39-125; apps/studio/modules/agents/agent-editor.tsx:132-141]
- **On failure:** Agent edits reject invalid references, tool options, tool names or dependent compilation before publication. A registry edit can save successfully but leave dependent agents non-runnable; disconnected MCP or missing tools can surface in compile errors. [confirmed: packages/builder/src/builder.ts:265-335; packages/builder/src/builder.ts:369-378; packages/agent/src/agent-spec.ts:39-101]
- **On failure:** A parent can still compile when its child's stored spec exists but the child fails compilation. Runtime tool construction expects to find that child in the compiled registry; a broken child can therefore also cause the runnable-agent listing to fail. [confirmed: packages/builder/src/builder.ts:337-345; packages/builder/src/builder.ts:369-378; packages/agent/src/agent-spec.ts:91-99; packages/agent/src/engine.ts:162-169; packages/agent/src/engine.ts:376-385; packages/agent/src/tool/task.ts:27-30]
- **Change here:** Studio forms for editor behavior, builder for mutation and publication, `agent-spec.ts` for compilation. [confirmed: apps/studio/modules/agents/agent-form.ts:61-103; packages/builder/src/builder.ts:265-378; packages/agent/src/agent-spec.ts:39-114]

## 5. Attach a file and read it from a skill

This flow turns uploaded documents into reference text an agent can request on demand. [confirmed: packages/builder/src/builder.ts:198-219; packages/agent/src/tool/skill.ts:29-70]

```mermaid
sequenceDiagram
  participant S as Studio
  participant B as API and builder
  participant O as Object store
  participant P as Registry store
  participant M as Agent skill tool
  S->>B: Upload raw file to an existing skill
  B->>B: Validate and extract text
  B->>O: Store original and extracted text
  B->>P: Save metadata and refresh agents
  M->>O: Read extracted text through builder reader
  M-->>M: Return page and continuation offset
```

- **Trigger and rules:** Existing skills support a raw upload with a URI-encoded filename header, not multipart. Empty bodies, missing or invalid names, case-insensitive duplicate filenames, and files with no extractable text are refused. The upload request limit is 25 MiB, not the 1 MiB default. [confirmed: apps/studio/modules/registry/item-editor.tsx:190-195; apps/server/src/handlers/registry.ts:48-62; apps/server/src/handlers/registry.ts:92-97; apps/server/src/server.ts:20-28; apps/server/src/server.ts:49-51; packages/contracts/src/registry.ts:41; packages/builder/src/builder.ts:198-206; packages/builder/src/extract.ts:19-28]
- **State and side effects:** Original bytes and extracted text are written before metadata is saved and agents refreshed. The original has a download endpoint; the read-only skill tool instead reads extracted text in pages of up to 12,000 characters. File deletion removes metadata before the two objects. [confirmed: packages/builder/src/builder.ts:207-240; packages/builder/src/builder.ts:337-350; packages/builder/src/builder.ts:380-385; apps/server/src/handlers/registry.ts:64-82; packages/agent/src/tool/skill.ts:7-10; packages/agent/src/tool/skill.ts:29-70; packages/agent/src/tool/skill.ts:91-95]
- **On failure:** Extraction errors return a field error before storage; missing files return 404 through HTTP. Separate object and metadata writes are not atomic and can leave orphaned data after a partial failure. [confirmed: packages/builder/src/builder.ts:198-240; apps/server/src/handlers/registry.ts:60-82] [assumed: earlier writes are not rolled back by a later failure]
- **Change here:** Registry handlers for upload/download, `extract.ts` for text decoding, builder for writes/deletes, and `tool/skill.ts` for model access. [confirmed: apps/server/src/handlers/registry.ts:48-82; packages/builder/src/extract.ts:19-59; packages/builder/src/builder.ts:198-240; packages/agent/src/tool/skill.ts:29-70]

## State transitions

| Entity | From → to | Trigger and actor | Evidence |
|---|---|---|---|
| Session | Absent → created; previous run pointer → new run pointer | Chat/API user creates the session and submits a continuation; the store advances only if the expected pointer matches. | [confirmed: packages/agent/src/engine.ts:213-221; packages/agent/src/engine.ts:239-272; packages/agent/src/store/postgres.ts:76-88] |
| Run | Absent → `running` | Engine stores a new run on a valid request. | [confirmed: packages/agent/src/engine.ts:252-272; packages/agent/src/store.ts:185-203] |
| Run | `running` → `completed`, `max_steps`, `looped`, `budget_exceeded`, `aborted` or `failed` | The loop returns an outcome after normal completion, a guard, cancellation or failure; the owner closes it. | [confirmed: packages/agent/src/loop.ts:85-109; packages/agent/src/engine.ts:334-357; packages/agent/src/store/postgres.ts:90-106] |
| Run | `running` → `running` with new owner, or → `interrupted` | The recovery sweep claims an expired owner and resumes an eligible run or closes it. | [confirmed: packages/agent/src/engine.ts:445-480] |
| Approval | Absent → pending → granted or rejected | Gate creates the request; a reviewer reply, timeout or run cancellation settles it. | [confirmed: packages/agent/src/permission.ts:72-121; packages/agent/src/permission.ts:153-170] |
| Stored agent | Absent → saved; saved → runnable or broken; saved → removed | Builder saves a valid spec, recomputes availability when inputs change, or removes an unreferenced agent. | [confirmed: packages/builder/src/builder.ts:119-140; packages/builder/src/builder.ts:265-286; packages/builder/src/builder.ts:369-378] |
| Skill file | Absent → attached → removed | Studio/API user uploads to an existing skill or removes a referenced file. | [confirmed: apps/server/src/handlers/registry.ts:48-82; packages/builder/src/builder.ts:198-240] |

## Glossary

- **Agent spec:** Stored inputs compiled into an executable agent, not the execution itself. [confirmed: packages/builder/src/builder.ts:337-352; packages/builder/src/builder.ts:369-378]
- **Session / run:** A session keeps the selected agent and conversation across tasks; a run executes one task. [confirmed: packages/agent/src/engine.ts:213-282]
- **Registry:** Shared configuration items; a **ceiling** is the upper limit on tool permissions. [confirmed: packages/contracts/src/registry.ts; packages/builder/src/builder.ts:355-367]
- **Checkpoint / lease:** A checkpoint holds resumable step state; a lease tells other processes when an owner has gone stale. [confirmed: packages/agent/src/loop.ts:168-175; packages/agent/src/engine.ts:431-458]
- **SSE:** Server-sent events, the HTTP feed Chat follows for run progress. [confirmed: apps/server/src/event-feed.ts:11-43; apps/server/src/handlers/run.ts:34-39]
- **MCP:** Model Context Protocol, used here to bring external tools into agents. [confirmed: packages/agent/AGENTS.md:8-10; packages/agent/AGENTS.md:39-50]
