# Yellow Duck — Platform Blueprint

**Design proposal · 2026-12-23 · Code snapshot `8b0e9ec`**

**Redesign Yellow Duck from first principles while keeping the existing engine.** Yellow Duck should be a production platform for
building, testing, releasing, running and governing AI agents. Start with one guarantee: the agent revision a builder
tests must be the revision the platform validates and executes.

This proposal covers the full path from a saved draft to a production run. It does not authorize delivery.
The observations below come from static inspection. The examples, interfaces and acceptance criteria describe the
target design, not measured results or features guaranteed to exist today.

## 1. Product vision

What must be true for an organization to trust Yellow Duck with its business operations?

| Pillar | Responsibility | Success condition |
|---|---|---|
| Build | Define agents, tools, knowledge, instructions and behavior | Builders create agents without writing infrastructure code. |
| Test | Simulate, debug, compare and evaluate | Builders know what to expect before release. |
| Deploy | Version, approve, promote and roll back | Operators control which behavior reaches production. |
| Run | Execute, delegate, interact, recover and deliver | Agents complete real work safely. |
| Govern | Control access, security, cost, quality and auditing | Organizations can explain and manage what happened. |

```text
Design → Build → Test → Review → Release → Deploy → Execute → Observe → Improve
  ↑                                                                      │
  └──────────────────────────────────────────────────────────────────────┘
```

These are product responsibilities. They do not require separate services.

## 2. What to keep and what to redesign

Keep versioned agent data, contracts-first development, model and tool ports, sequenced events, sessions distinct
from runs, dependency pins, toolboxes, the registry, permissions and guardrails. Keep the memory and PostgreSQL
store adapters for testing and production. Keep Chat and Studio separate, with shared UI primitives.

| Area | Concern | Target |
|---|---|---|
| Builder | Many domains share one implementation | Explicit owners behind a stable interface |
| Agent resolution | Validation and execution can resolve separately | Resolve once and execute that candidate |
| Runtime state | Some interactions depend on a live process | Durable state where a restart must not lose work |
| Studio Test | Builders and users have different interaction controls | Same execution contract and result interpretation |
| Agent configuration | Independent settings obscure effective behavior | Composable declarative definition |
| Releases | Versions, labels, dependencies and tests need a common identity | Immutable manifest linked to evidence |
| Tool execution | Safety decisions span multiple stages | Explicit lifecycle for operations that change state |
| Observability | Execution history alone cannot establish quality | Run evidence with distinct quality signals |

For example, the [HTTP handler](../../apps/server/src/handlers/run.ts#L73) looks up an agent for validation without
passing the requested selector. The [engine](../../packages/agent/src/engine.ts#L569) later considers session pins
and selectors, and [Builder](../../packages/builder/src/builder.ts#L4545) can resolve different definitions.
A published version might require a reference number while a draft requires a receipt. Test both directions before
calling this a confirmed bug: valid draft input could be rejected, or invalid draft input could pass validation.

## 3. Target architecture

Keep a **modular monolith** initially. Separate three logical planes by responsibility, not by process or database.

```text
┌──────────────────────── EXPERIENCE PLANE ────────────────────────┐
│ Studio             Chat             API / SDK         Channels  │
└──────────────────────────────┬──────────────────────────────────┘
                       Public contracts
┌──────────────────────────────▼──────────────────────────────────┐
│                         CONTROL PLANE                           │
│ Identity · Catalog · Registry · Governance · Connections         │
│ Configuration · Knowledge · Releases · Deployments · Evaluation │
│ Resolve, authorize and validate                                 │
└──────────────────────────────┬──────────────────────────────────┘
                     Resolved execution plan
┌──────────────────────────────▼──────────────────────────────────┐
│                        EXECUTION PLANE                          │
│ Prepare context → Agent loop → Finalize outcome                 │
│ Models · Tools · Subagents · Policies · Effects · Recovery       │
└──────────────────────────────┬──────────────────────────────────┘
                               ▼
 PostgreSQL · Object storage · Providers · Secrets · APIs · Telemetry
```

The **experience plane** collects requests and presents outcomes. It does not decide permissions, resolve releases
or certify results. The **control plane** determines what may execute and under what constraints. The **execution
plane** runs that plan and enforces those constraints without knowing about Studio forms or promotion workflows.

Introduce separate workers, brokers or services only when operational evidence justifies the extra coordination.

## 4. Core domain model

```text
Organization / workspace (proposed scope)
├── Members, permissions, settings and policies
├── Providers, connections and secrets
├── Catalog: agents, toolboxes, skills, prompt blocks, knowledge bases and guardrails
├── Releases, deployments and evaluation datasets
└── Runtime: sessions, runs, events, waits, artifacts, usage and costs
```

Decide who owns shared resources and how scopes isolate them before expanding access. This hierarchy is a design
option, not a claim that Yellow Duck already implements organization and workspace tenancy.

| Concept | Definition |
|---|---|
| Agent | Stable identity for a capability |
| Draft | Mutable working configuration with a revision |
| Version | Immutable snapshot of one resource |
| Release | Immutable manifest of an agent and its resolved dependencies |
| Deployment | Binding that makes a release available in a particular context |
| Session | Continuing interaction and its scoped context |
| Run | One execution request |
| Step | One bounded iteration of execution |
| Tool call | Request to use a capability |
| Effect | Operation that can change external or persistent state |
| Wait | Pending interaction required to continue execution |
| Artifact | File or other durable result |
| Event | Recorded fact about execution |
| Evaluation | Evidence measuring behavior against expectations |

For example, **Expense Assistant** is an agent. Version 12 captures its definition. Release 42 combines version 12
with expense policy v7, finance toolbox v4, receipt skill v3 and guardrail v5. Production points to release 42.
An employee's expense review is one run. Moving production to another release must not rewrite that run's history.

Introduce these distinctions without immediately replacing existing versions and labels.

## 5. One execution contract

**Resolve once. Validate against that revision. Execute the same candidate.** A candidate is the exact saved draft
revision or published version, together with its resolved dependencies, selected for a run.

```text
Chat ─────────┐
Studio Test ──┤
API ──────────┤
Webhook ──────┤
Cron ─────────┼─→ Admit → Resolve candidate → Authorize and validate → Execution plan
Agent key ────┤                                                            │
Subagent ─────┘                                                            ▼
                                                               Same engine and outcome contract
```

Authenticate the actor, establish origin on the server and check access to the session and selector before exposing
candidate details. Check attachment membership and validate input against the resolved candidate. Reject stale draft
revisions and conflicting session pins. Distinguish a queued message from a new run: reject unsupported selector or
attachment changes rather than silently ignoring them.

### Proposed `ExecutionPlan`

| Part | Contents |
|---|---|
| Identity | Actor, resource scope, origin and session |
| Candidate | Agent ID, revision or version, release identity and dependency pins |
| Behavior | Instructions, selected model, input and output contracts, completion requirements |
| Capabilities | Visible and deferred tools, knowledge sources, skills and subagents |
| Constraints | Permissions, guardrails, budgets and execution limits |
| Context | Validated input, authorized attachments, memory scope and history references |

Keep two representations. The durable manifest records identities, versions, hashes, references and permitted metadata
for recovery and audit. The runtime representation holds compiled instructions and authorized capability handles.
Never embed credentials in the durable manifest.

**Pin behavior, but recheck authority.** Recovery restores the original pins and checkpoint instead of resolving the
latest label. If access has since been revoked, the worker must not use the earlier decision to perform a new action.

## 6. Declarative agent definition

Organize the [agent specification](../../packages/contracts/src/agent-spec.ts) around ten authoring concerns:

| Section | Responsibility |
|---|---|
| Identity | Name, description, ownership and discoverability |
| Instructions | Goals, role, reusable prompt blocks and variants |
| Intelligence | Model selection and generation behavior |
| Input | Structured fields, task requirements and attachments |
| Output | Text, objects, files, citations and presentation |
| Capabilities | Tools, skills, knowledge and subagents |
| Context | History, memory, retrieval and context limits |
| Governance | Permissions, approvals and guardrails |
| Execution | Steps, budgets, retries and termination |
| Quality | Completion criteria and evaluation references |

Illustrative authoring model only, **not** an importable `AgentSpec`:

```yaml
name: Expense Assistant
instructions:
  role: Review employee expense submissions
  blocks: [expense-policy, finance-response-style]
model:
  profile: reasoning-standard
input:
  fields: [amount, currency, description]
  attachments: [receipt]
output:
  schema: expense-decision
  artifacts: [review-report.pdf]
capabilities:
  toolboxes: [finance]
  knowledge: [expense-handbook]
  subagents: [policy-reviewer]
context:
  memory: user-preferences
  history: session
governance:
  policies: [finance-operations]
  guardrails: [confidential-data]
execution:
  maxSteps: 15
quality:
  completion: [valid-result, supporting-evidence]
```

Keep agents as data, reference resources by stable identity and make defaults inspectable. Configuring a capability
does not grant permission. Agent configuration cannot weaken mandatory platform policies.

## 7. Runtime stages and outcomes

```text
Admit → Resolve → Validate → Prepare context
                                   ↓
                              Invoke model ←───────────────┐
                                   ↓                       │
                            Interpret response             │
                                   ↓                       │
                   Authorize requested tools ⇄ Wait         │
                                   ↓                       │
                   Execute authorized tools, if any        │
                                   ↓                       │
                          Decide continuation ── Continue ─┘
                                   ↓ Finish
                  Validate and guard result → Persist → Publish
```

Each stage needs an owner, typed inputs and outputs, defined failure and cancellation behavior, applicable budgets,
audit evidence and a recovery strategy. Keep the [agent loop](../../packages/agent/src/loop.ts) focused on execution.

Distinguish three questions when evolving the [run contract](../../packages/contracts/src/run.ts):

| Question | Examples |
|---|---|
| Where is the run in its lifecycle? | Accepted, running, waiting, terminal |
| How did execution end? | Completed, blocked, cancelled, failed, interrupted, over budget, step limit or loop detected |
| What was the business result? | Approved, rejected, needs review, insufficient evidence, ticket created |

A completed run can return a rejected expense. A plausible answer does not prove that a ticket was created.

## 8. Tool execution and external effects

Keep toolboxes. Describe each operation by identity, input and output schemas, authentication requirements,
resource scope, effect classification, approval policy and execution constraints.

```text
Request → Validate arguments → Identify affected resources → Check permissions and guards
  → Obtain approval if needed → Recheck edits and current access → Execute
  → Validate and sanitize result → Record outcome
```

Approval applies to the actual operation. If a reviewer changes the destination or amount, recompute the affected
resources and safety decisions. Obtain fresh approval when the previously approved intent no longer applies.

For writes, distinguish requested, authorized, dispatched, confirmed success, confirmed failure, unknown outcome
and reconciled outcome. If the connection drops after ticket creation, a timeout does not prove the ticket is absent.
Keep a stable effect identity across retries. Reconcile uncertain writes or require review rather than repeating them.

## 9. Human interaction and durable waits

Use one wait lifecycle for approvals, editable approvals, questions, authentication requests, manual reviews and
authorized external responses. A wait identifies the run, step, call and attempt, expected actor or role, requested
information, allowed responses, expiry, checkpoint and resolution.

1. Persist the wait and a compatible checkpoint before releasing the worker.
2. Notify an authorized participant and show the permitted actions.
3. Atomically accept one valid response, accounting for cancellation and expiry.
4. Recheck ownership, access, pins and any edited operation before continuing.
5. Close denied, expired or cancelled waits without performing the requested effect.

Chat, Studio and future channels should present this same interaction contract. A restart must not lose the decision
or grant a second participant the right to repeat it.

## 10. Context, memory and knowledge

| Concept | Purpose | Lifetime |
|---|---|---|
| Conversation history | What happened in this session | Session |
| Working context | What the model needs now | Step |
| Run state | Progress on the current task | Run |
| Memory | Information retained for future interactions | Policy-controlled |
| Knowledge | Authoritative reference material | Resource-controlled |
| Skills | Reusable instructions and procedures | Version-controlled |
| Artifacts | Files consumed or produced | Retention-controlled |

```text
Platform requirements + agent instructions + resolved prompt blocks
  + authorized metadata + relevant memory + selected history
  + retrieved knowledge + current task and attachments + relevant tool results
  → Select within context budget → Model request
```

Explain which sources contributed context, why they were selected, what was omitted or compacted and how much space
they consumed. Apply the same access and redaction rules to inspection as to the source material.

Prioritize typed, scoped preferences and reliable history, then budgeting and inspection, retrieval with citations
and measured quality. Add semantic conversation recall only if evidence justifies it. Preserve opt-out and purge
across indexes. See [Agent memory](agent-memory.md) and [Knowledge and artifacts](knowledge-and-artifacts.md).

## 11. Multi-agent architecture

```text
Delegation:    Supervisor → Research / Policy / Analysis agents → Typed results → Supervisor
Handoff:       General assistant → Finance assistant → Conversation continues there
Orchestration: Receive → Extract → Validate → Human approval → Execute → Notify
```

Delegation keeps the parent responsible for the final result. Handoff transfers the conversation and requires
compatible terminal contracts. Predetermined branch and join decisions belong to a workflow, not necessarily a model.
Integrate an orchestrator separately if a real process requires one.

Pin child versions, scope shared context and bound recursion and parallelism. Children inherit restrictions, their
usage counts against the parent budget, and cancellation propagates. Validate child outputs and reconcile parent and
child state together after restart. Prove these properties before building a visual workflow designer.

## 12. Evaluation and release quality

| Level | Question |
|---|---|
| Static validation | Are configuration and dependencies valid? |
| Deterministic tests | Does this candidate satisfy saved cases? |
| Comparative evaluation | What changed against the previous release? |
| Production evaluation | How well does the deployed agent perform on real work? |

```text
Draft → Validate → Resolve candidate → Isolated tests → Evaluation report
      → Review → Immutable release → Deploy → Monitor
```

Check structured fields, required files, tool selection, confirmed effects, approvals, refusals, guardrails,
citations, child outcomes, cost, latency and recovery. Attach evidence to the exact candidate under test.

| Interactive Test | Automated Evaluation |
|---|---|
| Builder explores manually | Repeatable case checks expectations |
| Full interaction | Controlled fixtures |
| Explicitly approved connections | External writes isolated by default |
| Debugging | Release decisions |

An in-memory run store does not isolate external calls. Establish deterministic tests and isolated tools before
adding model-based judges. Keep bounded in-run correction separate from post-run scoring, which cannot change an answer.

## 13. Studio as an agent development environment

Organize Studio around the builder's work. Keep the selected agent and revision visible as the builder moves
from editing to testing, comparing results and requesting a release.

```text
Overview
Build           Agents · Toolboxes · Skills · Prompts · Knowledge
Quality         Test cases · Evaluations · Comparisons
Deploy          Releases · Deployments · Triggers · Channels
Operate         Runs · Pending actions · Activity · Usage and cost
Govern          Policies · Guardrails · Reviews · Audit
Administration  Members · Providers · Connections · Settings
```

Illustrative agent workspace:

```text
┌────────────────────────────────────────────────────────────────────┐
│ Expense Assistant                  Draft revision 24     [Release] │
│ Configure    Test    Evaluate    Versions    Runs    Settings      │
├────────────────┬──────────────────────────────┬────────────────────┤
│ Configuration  │ Agent configuration          │ Live Test          │
│ Overview       │ Instructions                 │ User input         │
│ Instructions   │ Review expense submissions…  │ Agent response     │
│ Model          │                              │ Tool calls         │
│ Input / Output │ Model                        │ Approval           │
│ Tools / Skills │ [Reasoning Standard ▼]       │ Results            │
│ Knowledge      │                              │                    │
│ Subagents      │ Resolved dependencies        │ [Send message]     │
│ Memory         │ Effective permissions        │                    │
│ Safety         │                              │                    │
│ Execution      │                              │                    │
├────────────────┴──────────────────────────────┴────────────────────┤
│ Validation passed · 8 dependencies · 3 permissions · 1 warning     │
└────────────────────────────────────────────────────────────────────┘
```

An effective configuration inspector should identify the saved revision, model, prompt blocks, visible and deferred
tools, knowledge bases, subagents, approval rules, guardrails, step limit and estimated context. Builders should be
able to inspect tool decisions, results and files, then promote exactly what they tested.

## 14. Chat as a work execution experience

Keep Chat organized around new tasks, available agents, conversations, pending actions, files and results,
connections and personal preferences. Show progress, streaming text, structured results, generated files, citations,
questions, approvals, connection requests, warnings, cancellation and recoverable failures in the conversation.

```text
Run contracts and events → Shared presentation model → Shared UI primitives
                                                         ├── Studio Test
                                                         └── Chat
```

Share timeline, tool-call, approval, question, connection, structured-result, artifact, citation, warning and outcome
views through `@xone/ui`. Keep navigation and data fetching specific to each app. The goal is identical interpretation
of the same execution, live and after reload, not identical screens.

## 15. Repository architecture

Preserve the [repository dependency rules](../../AGENTS.md): `contracts ← agent ← tools ← builder ← apps`.
Chat and Studio consume only contracts and shared UI internally. These are logical responsibilities, not a proposal
to move every file or create new packages.

| Home | Responsibility |
|---|---|
| `packages/contracts` | Resource definitions, run and evaluation contracts, routes and client |
| `packages/agent` | Compilation, lifecycle, model ports, tool dispatch, context, runtime policy, recovery and stores |
| `packages/tools` | Native capabilities, files, web operations and egress enforcement |
| `packages/builder` | Catalog, registry, admission, releases, access, connections, knowledge, memory, evaluations and triggers |
| `packages/ui` | Design system, shared resource views, run presentation and interaction primitives |
| `apps/server` | HTTP boundary, authentication, route policy and wiring |
| `apps/studio` and `apps/chat` | Builder and end-user experiences |

Start internal separation with [Builder](../../packages/builder/src/builder.ts). Its implementation spans more than
8,900 lines at the snapshot. The issue is independent domains sharing one implementation scope, not length alone.
Keep the public interface stable while extracting catalog, registry, release, admission, evaluation, knowledge,
memory, connection and access responsibilities when each has clear dependencies and tests protecting its behavior.

## 16. Data architecture

| Category | Data | Design characteristic |
|---|---|---|
| Configuration | Agents, settings, toolboxes, prompts | Mutable with revision control |
| Published resources | Versions, release manifests, dependency pins | Immutable |
| Runtime | Sessions, runs, checkpoints, waits | Transactional and recoverable |
| Evidence | Events, audit facts, evaluation results | Historical and traceable |
| Content | Files, knowledge documents, generated artifacts | Object storage with scoped metadata |

```text
Agent → Draft revisions → Versions → Release manifest → Deployment binding
                                                             ↓
Session ───────────────────────────────────────────────────→ Run
                                                             ├── Events and checkpoints
                                                             ├── Tool effects and waits
                                                             ├── Child runs and artifacts
                                                             └── Usage and evaluations
```

Assign one owner to each mutable decision. Use transactions for competing transitions and revision checks for edits.
Use relational structures for identity, ownership, relationships and integrity. Keep validated documents for
configuration that evolves as a unit. Separate secrets from ordinary configuration and define retention and deletion.

Append migrations, deploy compatible readers before writers and preserve historical hashes and recovery pins. Roll back
new admissions by restoring the previous binding. Drain or explicitly cancel pinned work before removing worker support.

## 17. Security and governance

| Question | Responsible concept |
|---|---|
| Who is requesting this? | Identity |
| Which resources can they access? | Authorization |
| Which revision is allowed? | Admission |
| Which operations are available? | Capabilities |
| Which actions need approval? | Permission policy |
| What content may pass through? | Guardrails |
| Which credentials may be used? | Connection ownership |
| How much can be spent? | Budget |
| What must be recorded and retained? | Audit and retention policy |

Effective authority is the intersection of applicable platform, organization, user, agent, tool and runtime
restrictions. A prompt, model response, configured tool or delegated child cannot grant additional authority.
Guard structured output before persistence and revalidate after redaction. Keep sensitive payloads out of events,
logs, tests and exports. Apply ownership checks to every entry point, including Studio Test and automated triggers.

## 18. Observability and explainability

An authorized operator should be able to identify the initiator, accepted input, release, dependencies, actual model,
resources, tool activity, approvals, confirmed results, stop reason, cost and quality evidence.

Illustrative run inspector, not production measurements:

```text
Run #12345 · Completed · Expense Assistant v12 · Release 42
Duration: 18.2 seconds    Steps: 4    Cost: $0.034

Timeline
  Input validated → Receipt processed → Policy retrieved → Policy reviewer completed
  → Approval received → Ticket creation confirmed → Result validated

Details
  Input · Resolved configuration · Tool activity · Approvals · Child runs
  Artifacts · Usage · Quality
```

Expose recorded actions and understandable decisions, not private model reasoning or unrestricted sensitive payloads.

## 19. Delivery roadmap

Each phase names the evidence needed before the next capability can depend on it.

### Phase 0 — Establish the baseline

Inventory contracts and entry points, agree on vocabulary and ownership, trace resolution and pinning, document
compatibility requirements and add characterization tests.

**Exit:** The team can explain and test the lifecycle from authoring through execution without relying on assumptions.

### Phase 1 — Build the execution foundation

Unify admission, actor-aware resolution, saved draft identity, dependency pins, attachment validation, session
continuation, queued messages and execution provenance.

**Exit:** Moving a label between validation and launch cannot change the candidate that runs. Unauthorized selectors
and foreign attachments are rejected.

### Phase 2 — Complete the builder-to-user experience

Support structured inputs, outputs, file requirements, effective configuration preview, interactive Studio Test,
approvals, questions, connections and shared result presentation.

**Exit:** Studio, Chat and the API agree on results, warnings, failures and cancellations, live and after reload.

### Phase 3 — Make execution safe and durable

Track effects, reauthorize edits, guard structured results, persist waits, resolve replies atomically and reconcile
parent and child runs after restart.

**Exit:** Restarting a worker or racing duplicate replies against cancellation cannot authorize a forbidden operation
or blindly repeat an uncertain write.

### Phase 4 — Connect release and quality management

Add isolated fixtures, datasets, richer assertions, comparisons, release manifests, promotion evidence, gates and
deployment history.

**Exit:** A release can be compared with its predecessor, promoted or rejected on evidence, and rolled back.

### Phase 5 — Improve context and knowledge

Add scoped preferences, context budgets, knowledge preview, retrieval evaluation, versioned prompt variants and
ordered declarative transformations. Introduce semantic recall only if justified.

**Exit:** Context selection is explainable, measurable, permission-aware and consistent with retention controls.

### Phase 6 — Expand agent capabilities

Strengthen supervisor delegation, typed child results and handoff contracts. Add approved model variants, bounded
correction, model-based evaluation and provider resilience where needed.

**Exit:** Complex runs remain bounded, observable and recoverable under the same permissions and budgets.

### Phase 7 — Extend distribution and integrations

Pilot messaging channels, external integrations, published agent access, event-driven automation and workflow
integration. Scale workers independently only when justified.

**Exit:** New channels reuse the execution and governance model. Duplicate deliveries, forged actions and channel
outages do not bypass approval or lose the underlying session.

## 20. End-to-end reference agent: expense review

Create the reference agent through the existing agent API, not as a hardcoded implementation. An employee submits a
receipt, amount, currency and description. The agent validates the submission, reads the receipt, retrieves policy,
delegates a policy check and produces a structured decision. It requests approval where required, creates a ticket
only when authorized, generates a review document and returns evidence and citations.

| Scenario | What it proves |
|---|---|
| Draft requires a different attachment from production | Candidate resolution |
| Employee uploads a receipt | Artifact ownership |
| Agent reads a policy | Knowledge access |
| Agent delegates a review | Child authorization and version fidelity |
| Agent requests approval | Human interaction |
| Worker restarts during review | Recovery |
| Reviewer edits the amount | Revalidation and authorization |
| Reviewer denies the request | No ticket is filed or reported as filed |
| Ticket creation times out | Effect reconciliation |
| Model returns invalid JSON | Output validation |
| Required report is missing | Warning semantics |
| User reloads Chat | Event replay |
| A new version is promoted | Existing run pins survive |
| Previous release is restored | Rollback for new admissions |

Use this scenario throughout delivery. For example, Studio and Chat should show the same `{"amount":42,"decision":"review"}`
with its citation and any missing-file warning. That decision alone must never count as confirmation of a ticket write.

## 21. What to defer

| Defer | Reason |
|---|---|
| Complete rewrite or competing engines | Preserve working behavior and consistent governance. |
| Generic visual workflow canvas | Prove delegation and durable interaction first. |
| Microservices everywhere | Require evidence that operational gains justify coordination costs. |
| Arbitrary tenant TypeScript | Avoid a new trust boundary. See the [custom-code decision](phase5-custom-code-decision.md). |
| Large provider catalog | More adapters do not fix execution correctness. |
| Automatic self-improvement | Establish evaluation and release governance first. |
| Universal plugin framework | Wait for concrete extension requirements. |
| Multiple vector databases | Let measured retrieval quality drive infrastructure. |
| Every messaging channel | Prove identity and durable interactions on one channel. |
| Generic database rewrite | Let resource integrity and compatibility guide changes. |

## 22. What each participant should be able to verify

Use one expense submission to connect the builder's test, the release decision and the employee's result.
Use separate sessions and controlled test inputs. Compare behavior without copying an employee's receipt into Studio.

| Participant | Question | Evidence available to that participant |
|---|---|---|
| Builder in Studio | Did I test the revision I saved? | Requested and resolved revision, input contract, dependency versions and isolated case results. |
| Release reviewer | What changed since production? | Candidate comparison, failed or missing cases, applicable release rules and the proposed target. |
| Employee in Chat | Was my ticket filed? | Confirmed ticket reference, pending action or explicit failure, consistent after reload. |
| API client | Can I distinguish a refusal from an interrupted run? | Structured outcome, safe reason and the same authorized result references shown in Chat. |
| Operator | Can I explain a retry or rollback? | Run and release identities, deployment history, checkpoint and external operation status within the operator's scope. |

The server determines what each participant may see. A shared run identifier helps correlate records but grants
no access to the receipt, private configuration or another user's session.

## 23. Recommended decisions and next steps

The [domain model and execution contract](domain-and-execution-contract.md) details the first decisions for review,
including candidate identity, permissions, storage, client behavior and migration evidence.

| Decision | Recommendation |
|---|---|
| Product | Production agent lifecycle platform |
| Architecture | Modular monolith with explicit logical planes |
| Runtime | Extend the existing Yellow Duck engine |
| Agent definition | Declarative, versioned data |
| Execution | One admission contract and immutable resolved candidates |
| Authorization | Recheck current authority at sensitive boundaries |
| Storage | Keep PostgreSQL and object storage |
| UI | Separate Studio and Chat with shared interaction primitives |
| Human interaction | Durable typed waits |
| Tools | Governed capabilities with explicit effects |
| Context | Scoped, budgeted and inspectable |
| Multi-agent | Delegation and handoff before graph orchestration |
| Evaluation | Deterministic evidence before model-based judging |
| Releases | Immutable manifests and controlled deployment |
| Migration | Incremental, compatible and reversible |

### 23.1 What should a run preserve?

**Recommendation for review: freeze the selected behavior and recheck the caller's authority.** Review these
rules separately from who may test drafts, how long snapshots survive and when a release may reuse test results.
No implementation or rollout is approved by this proposal.

| Decision | Alternative | Recommendation and cost |
|---|---|---|
| Who controls a shared toolbox? | Let the agent owner grant access to everything the agent references. | Keep the toolbox owner's access rules. Callers may need separate setup, but publishers cannot grant rights they do not control. |
| What identifies the tested behavior? | Save only the agent revision and resolve dependencies at launch. | Capture the revision and resolved dependencies together. This requires a consistent read and can reject a concurrent edit, but a toolbox update cannot silently change what the worker runs. |
| What survives a wait? | Treat approval as permission to finish the run. | Keep the decision for the reviewed action. Recheck current access before dispatch, even if that stops approved work. A changed action needs fresh approval. |

Consider expense draft 24. If draft 25 replaces it **before** Builder resolves a request for 24, Studio should ask
the builder to review the newer revision. If the save happens **after** resolution, the worker should use 24.
Now suppose finance revokes access to the ticketing tool while the run awaits approval. Even if the reviewer
approves the original amount, the worker must not file the ticket. The run history should explain both facts.

### 23.2 Which decisions can wait?

| Reviewer | Open question | Until reviewers decide |
|---|---|---|
| Product and access owners | Which non-admin testers or integrations would lose access under administrator-only draft testing and published-only defaults? | Inventory affected callers. Keep permission changes out of the validation fix. |
| Runtime and storage owners | How long must an interrupted draft remain recoverable, and when must its content be deleted? | Make no recovery promise. If the original snapshot is missing, mark the run interrupted rather than loading today's draft. |
| Release owners | What comparison demonstrates that publication changed only metadata? | Rerun the cases on the published candidate whenever equivalence is unproven. |

### 23.3 What evidence would justify a change?

Start with [slice A of the execution contract](domain-and-execution-contract.md#6-migration-slices-and-acceptance-evidence).
For an authorized tester, the expense draft should accept a receipt and amount but reject a reference number alone.
Production should do the reverse. If all four cases pass, investigate selection timing before proposing a fix.
A passing input check alone cannot establish what the worker executed.

To test that distinction, select production release 42, move the label to 43 **after resolution but before launch**,
then compare the validation schema, model request and stored dependency versions. All three should identify 42.
A new run that independently resolves the label should select 43. Testing only the draft would miss a worker that
looks up the production label twice. These are proposed checks, not observed results.

This first proof covers one execution contract and reproducible configuration. The other three guarantees need
separate evidence: enforce revoked access, preserve the reviewer's decision across a restart and show which
published candidate the release tests covered.

### 23.4 Who may change an agent or run it?

**Authorize each action separately.** Keep the existing administrator checks for agent changes. Give a contributor
who only needs to test one agent a way to request that specific right rather than making them an administrator.
Whether to introduce that grant remains open. The initial proposal below does not grant it.

At `8b0e9ec`, the [server route policy](../../apps/server/src/auth/policy.ts#L101) requires recent administrator
authentication to create, save, publish or promote an agent. It classifies draft reads and run creation as
authenticated. Running a saved test case (`agentTest.run`) has its own administrator check. These route checks
alone do not establish who can select a draft through `run.create`.

| Action | Proposed initial rule | What the action does not grant |
|---|---|---|
| Create an agent | A recently authenticated administrator creates the catalog entry. | Ownership of the resources it references. |
| Edit a draft | A recently authenticated administrator saves against the expected revision. | Permission to overwrite another editor's newer save. |
| Test a saved draft | An administrator explicitly selects the saved revision in a separate test session. No fresh sign-in for testing alone. | Exemption from tool approvals or access to someone else's connections. |
| Publish a version | A recently authenticated administrator publishes the reviewed revision. | Permission to publish changes to a referenced toolbox. |
| Deploy or roll back | A recently authenticated administrator moves the target label after its release checks pass. | Permission to redirect runs already in progress. |
| Run a published agent | An authenticated caller may use an allowed published target with an authorized session and inputs. | Permission to select a draft, edit the agent or use every configured tool. |

The table covers interactive users. For tokens, agent keys and automated triggers, see the execution contract's
[credential rules](domain-and-execution-contract.md#2-ownership-and-authority) and
[entry points](domain-and-execution-contract.md#3-candidate-identity-and-selection).
Studio and Chat should show only available actions, but the server
and Builder must enforce the same limits for direct requests.

### 23.5 Who controls a shared dependency?

Keep decisions with the resource owner. For example, [Builder's toolbox rules](../../packages/builder/src/access.ts#L32)
distinguish reading, proposing changes, maintaining and publishing. A signed-in employee can propose a change to
an organization-visible toolbox without becoming a maintainer. Even an administrator cannot publish another
user's toolbox directly. It requires a separate review.

Apply that distinction to the expense agent:

| Situation | Allow | Deny |
|---|---|---|
| A non-admin ticketing toolbox maintainer wants to test an integration. | Maintain the toolbox under its own rules. | Test the expense agent's draft solely because it references that toolbox. |
| An employee runs the published expense agent. | Submit a receipt from their own authorized session. | File a ticket using the publisher's personal connection. |
| An administrator investigates a failed run. | Inspect permitted run records under the session management rules. | Act as the employee solely because the administrator can manage the session. |

**Decision for product and access owners:** do contributors need to test an agent without editing or publishing
it? If so, identify the agents and testers first. Consider a revocable test grant limited to one agent. Compare
it with administrator-assisted testing using the same saved cases. The grant would shorten the feedback loop but
would also require an owner who can issue and revoke it. Neither option should change whose credentials a tool uses.

### 23.6 What must survive a worker restart?

**Restore the same candidate at the last safe checkpoint.** The candidate records what the worker should run.
The checkpoint records how far this run got. Neither proves that the next action is still allowed or that an
external action failed just because the worker never received a reply.

| Boundary | Proposed record or check |
|---|---|
| Candidate at admission | Record the agent ID, draft revision or published version, content hash, resolved dependency and child versions, model selection, effective behavior settings and compiler format. Retain the immutable content or protected references to it. A hash alone cannot restore draft 24. |
| Run at admission | Bind the candidate to the run, actor, origin, session, parent if any, validated input and authorized attachment references. Keep personal inputs out of reusable candidate snapshots. |
| Checkpoint during execution | Record completed steps, pending waits, the exact action reviewed, and each external operation's stable identity and known outcome. Save the operation identity before dispatch. |
| Live checks on resume | Enforce the original restrictions and current mandatory policy. Recheck resource access and resolve authorized credentials at use time. Never store credential values in a snapshot. |

Follow the [capture and commit rules](domain-and-execution-contract.md#4-admission-persistence-and-recovery)
before launching a worker. A saved model selection cannot freeze a provider alias or an external knowledge source.
Describe those limits in evaluation evidence rather than promising identical answers.

#### Restart during expense review

Suppose the worker stops after a reviewer approves a ticket for draft 24. Draft 25 is now current. Restore 24 and
its compatible checkpoint. If either is missing or incompatible, mark the run interrupted and explain why. Never
start 25 as a recovery attempt.

| Last known ticket state | Safe next step |
|---|---|
| Definitely not sent | Check that the approval still covers the exact action and that access remains valid. Request fresh approval if the amount changed. Revoked access blocks dispatch regardless of approval. |
| Sent, outcome unknown | With current authorization, look up the original operation by its stable identity. Record a confirmed ticket. If the outcome remains uncertain, require manual review rather than sending another request. |
| Ticket creation confirmed | Resume after the write. Reuse the recorded ticket reference without creating a second ticket. |

#### When may the snapshot be deleted?

Replacing a draft or moving a label does not make the old content disposable. For routine cleanup, wait until the
recovery window expires, no active or waiting run needs the snapshot, and no release or retention obligation
requires it. Check shared references before removing any underlying content. If mandatory deletion takes precedence,
mark affected runs that can no longer recover as interrupted and retain only permitted audit facts.

**Open decision for runtime and storage owners:** specify when the recovery window starts, how long a pending
approval may extend it and which deletion obligations override it. Until then, make no recovery guarantee. Before
offering one, [slice D](domain-and-execution-contract.md#6-migration-slices-and-acceptance-evidence) should demonstrate
the same restart outcomes with memory and PostgreSQL storage, including a lost ticket response and a missing draft.

### 23.7 Which test results count toward a release?

**Evaluate a specific candidate, then promote that same candidate.** A version identifies the published agent
definition. A release also fixes the dependencies that were evaluated. A label tells new callers which release to
use. Moving a label must never rewrite a release or its test results.

For the first production release, rerun the required cases on the immutable published candidate. This costs an
extra evaluation but avoids assuming that publication preserved behavior. Allow reuse later only under a documented
comparison rule. Keep the original report attached to the tested identity and link the comparison to both identities.

| Change since testing | Proposed treatment |
|---|---|
| Only draft revision and publication metadata differ | Require a recorded match of the spec content, resolved behavior and evaluation conditions before crediting the original results. Otherwise rerun. |
| A prompt, input schema, tool version, child target, model selection, guardrail or compiler format changed | Treat it as a different candidate. Run the required suite again. |
| The case data, fixtures, assertions or scoring rules changed | Keep the original report for history. Run the current suite before comparing against its thresholds. |
| Release policy or reviewer authority changed | Reassess under current rules. A previous approval cannot waive a new requirement. |
| A required dependency or evaluation condition cannot be verified | Mark the comparison inconclusive. Block promotion until the required evidence is available. |

For example, draft 24 passed with finance toolbox v4. Publication selects v5. Even if the agent text is identical,
the v4 report cannot qualify v5. Test the published candidate with v5 or explicitly select v4 and evaluate that
candidate. Never edit the old report to show v5.

### 23.8 Who can promote a release, and what happens on rollback?

1. **Prepare.** In Studio, show the target label, its current release, the proposed release and the differences.
   Attach the case suite and fixture versions, per-case outcomes, comparison baseline and known limitations.
   Use isolated tools for automated cases. A manual demonstration cannot replace a required case.
2. **Decide.** Require all mandatory cases to pass. Missing, skipped or inconclusive required results block promotion.
   Check the target's cost, latency and quality limits against the report. A release owner must define those limits
   and any required independent review before enabling the target. Record rejected decisions as well as approvals.
3. **Promote.** Recheck the administrator's authority and the applicable rules. Change the binding only if it still
   points to the reviewed predecessor. Record the actor, time, target, old and new release IDs, evidence references,
   rule version and reason with the change. If another operator moved the label, refresh the comparison and review again.
4. **Observe.** Compare failures, unconfirmed writes, policy denials, latency and cost by release. A confirmed
   unauthorized action or duplicate write should stop new admissions on that path and trigger investigation.
5. **Roll back.** Check that the previous release is still permitted and runnable. Apply the same guarded label
   change and record a new decision. If no safe release is available, keep admissions paused. Reconcile outstanding
   effects separately. Moving a label cannot undo a ticket already filed.

If production moves from 42 to 43 and back to 42, a new independent request should select 42. A waiting run on 43
must either finish on 43 with current permissions or be explicitly stopped. Never resume its checkpoint on 42.
Keep compatible workers available until those runs finish or operators resolve them.

### 23.9 When is the first production pilot ready?

Start with one expense agent and one controlled target. The following checks are proposed acceptance criteria,
not results. Record the candidate, environment, expected outcome, observed outcome and evidence for each check.

| Guarantee | Deciding check | Reason to stop |
|---|---|---|
| One execution contract | Submit the draft and production inputs from §23.3. Compare Studio and Chat with equivalent API requests for their respective targets. | The same authorized target and input produce different admission decisions. |
| Reproducible configuration | Move a label between validation and launch, then restart the worker. Compare the captured candidate with what executed. | The worker substitutes a newer definition or cannot identify its dependencies. |
| Governed capabilities | Run an allowed ticket request, then revoke access during a separate approval wait. | The authorized path fails or the revoked operation reaches the ticket service. |
| Durable decisions | Race duplicate replies with cancellation, restart after a lost ticket response and reload the result. | More than one decision wins, a write repeats, or a client reports an unconfirmed ticket as filed. |
| Release evidence | Change a dependency after testing, attempt promotion, then rehearse an authorized rollback with a waiting run. | Stale evidence qualifies the release, or rollback changes the waiting run's candidate. |

**Decision for review:** adopt the five guarantees as the minimum pilot criteria. Product and access owners must
settle caller eligibility, runtime and storage owners must define the recovery window and deletion rules, and
release owners must specify mandatory cases, limits and reviewers. Until those decisions and checks are recorded,
keep the pilot isolated. Start with the input baseline in §23.3; it requires no production policy or storage change.
