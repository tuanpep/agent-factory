# @xone/builder

Configuration managed through the API: agents, the registry items they reuse (policies, skills, MCP servers,
prompt blocks) and model providers. `Builder.create(config, { agents, registry, native, env, providers })` loads
persisted platform settings and model providers, connects the registry's MCP servers, compiles the stored agents into a
live registry, and wires the engine to it. Any save or settings update recompiles every agent.

## Rules

- Depends on `@xone/contracts`, `@xone/agent` and `@xone/tools`. Never import from `apps/`.
- Do not read `process.env`. Apps pass config and the database URL in.
- PostgreSQL code stays in the adapters: `agent-store/postgres.ts`, `registry-store/postgres.ts`,
  `artifact-store/postgres.ts`, `provider-store/postgres.ts`, and `toolbox-store/postgres.ts`. A new adapter joins the
  store contract tests.
- `provider-store.ts` and `provider-store/postgres.ts` persist Studio-managed model providers with their API keys only
  as `SecretBox` sealed ciphertext; plaintext keys never leave the builder except when constructing the selected
  provider's model client and are redacted from stored records, events and exports.
- Classifier guardrails resolve their Studio provider and model through `@xone/agent`'s Model port; a provider used
  by a guardrail cannot be removed. HTTP guardrails POST through `HttpRequest.send` (so every hop runs through
  `Egress.inspect`) and resolve credential secret references through the `resolveSecret` server callback, never
  storing or returning secret values.
- `toolbox-store.ts` and `toolbox-store/postgres.ts` own versioned toolboxes in the current per-scope pattern:
  `toolbox` head, immutable `toolbox_version`, `tool_definition_snapshot` and `toolbox_test` in scope `toolbox`.
  The unified `config`/`config_version` store proposal remains a future cross-cutting migration.
- `agent-plugin-folder.ts` reads an untrusted Agent Plugins folder with `@xone/contracts/agent-plugin`. It saves, runs
  and fetches nothing, and every path goes through its link check.
- `plugin-import.ts` previews and applies an uploaded package as drafts, through the same writes and permissions as by
  hand, and records each draft's plugin in the registry store. An imported MCP draft is `held`: saving, starting,
  reloading and settings changes connect to none; only a test, sync or publish does. A new path that connects
  toolbox versions checks `held` too.
- `plugin-export.ts` writes published skills and MCP servers as a package the reader takes back. It reads each item
  with the caller's permissions and writes no header, query value or skill that is or looks like a secret; whatever it
  leaves out it reports.
- `secret-box.ts` seals with a purpose, owner and name. A new sealed field also goes into `rewrap.ts`, or key rotation
  misses it and removing the old key loses it.
- `secrets.ts` holds Phase 1 environment-backed secret references and `values()` redaction; `hash.ts` owns canonical
  JSON and definition hashing. Platform behavior settings are persisted through the registry store's `setting` table
  as the fixed `settings` key.
- `sampling.ts` scores a sample of delivered runs under `scoring.sampling`. It only reads runs; its records live beside
  scores in `score-store.ts` and never reach score listeners, traces or test cases. Every limit (consent, scope,
  retention, budget) is checked when a run is sampled and again when it is scored. Money fails closed: no call without a
  configured price, and a sent call is stored as of unknown cost before it goes out.
- `completion.ts` compiles an agent's `completion` policy into the engine's rules, with the judge's prompt and verdict
  from `scoring.ts`. An enabled judge with no usable provider or price is unavailable, never a pass; a release stores its
  provider and model.
- `run-facts.ts` keeps one append-only fact per ended run, which outlives the chat (ADR 009). It picks every field by
  name and stores identifiers, fixed words, counts and times only; never add message text, arguments, resources, error
  text or names of people. It assumes an answer to 07 Q3 that has not been given.
- `run-audit.ts` projects one run and its delegated runs for audit on every read. It stores nothing and never adds the
  task, inputs, model text, tool arguments, output or error messages; a new field must hold none of them.
- `evidence.ts` checks stored citations against the viewer's current access before they are served; new places that
  serve runs or events must go through it, `context.selected` references included. Stored records are never rewritten.
- `artifacts.ts` owns generated file writes, scoped reads and cleanup. A file past retention is refused by every read
  at once, not only after the sweep removes it; signed links never outlive it. `artifact-store.ts` owns the metadata port;
  `file-store/s3.ts` stores the bytes. Artifact cleanup never touches skill attachments or ready files.
- An item in use (by an agent, or as the ceiling) cannot be deleted. An MCP server must connect before it is stored;
  `${env:NAME}` in header values is filled from `env`, only for names in platform settings `registry.allowEnv`
  and toolboxes whose owner is an admin (never in a URL),
  so secrets never reach the store. The registry never starts a command: a stored stdio server is recorded as an error.
- Every write compiles first: a definition that cannot run is refused and stored nowhere.
- `release.ts` and `agent-freeze.ts`'s `freeze`/`compileNode` own release manifests. A published version runs from its manifest:
  anything new that changes behavior is pinned there (and bumps `Release.COMPILER` when old manifests would read
  differently). Current platform settings may only narrow it. Never rewrite a stored manifest or hash, and never put a
  secret value, or a digest of one, in it.

- `routing.ts` applies an agent's routing choice: only prompt, recorded parts and models change. `agent-compiler.ts`
  compiles every choice when the agent compiles, and `agent-freeze.ts` pins it in the release. Rules read user attributes only from
  `Options.activeUser`, and a choice that is no longer approved or no longer selected is refused, never replaced.
- `provider-switch.ts` owns the approved provider switch: what may be enabled (writes only, so a later revocation never
  stops an agent from compiling), the pinned alternatives and the checks made again before each call of one. Current
  settings can only take away what a release pinned.
- `release-rule.ts` decides what may serve without a second person: every shared version under `governance.mode:
enforce`, and in any mode whatever a builder publishes while workspace isolation is on (`governance.secondPerson`).
  A builder never approves or releases a version they contributed to.
- `release-gate.ts` judges release comparisons; `agent-releases.ts`'s `promoteAgent` is the only place a release policy is
  enforced, and any new path that moves an agent label goes through it or skips guarded labels (as publish does). Label
  movements are appended by the agent store's `promote` in the same write.
- `agent-test-isolation.ts` binds what a test run may reach: only built-in file, memory, clock and skill tools run,
  over fresh stores; every other tool and service guardrail answers from the case's fixtures or is denied. A new tool
  or a guardrail type that leaves the process must be covered there. `agent-test-assertions.ts` judges what was recorded. `agent-test-conversation.ts`
  sends the further turns of a case in one session behind the same walls; a simulated user is a Studio provider call,
  like a judge, and its spend is not the agent's.

- `integrations.ts` governs a bound agent key or trigger. `admitRun` applies it, so every entry point does; a new one
  starts through `integrations.start` and a new read path for agent keys goes through `integrations.authorize` and
  `project`. A caller that was ever bound never falls back to unbound access.

- `channels.ts` is the messaging channel: verify, then claim the event, then dispatch through `admitRun` with the
  event as the run's request identity. Replies are derived from stored runs and waits into the `channel-store` outbox.
  A new channel adapter implements `ChannelPort.Port` in `channel/`; it must be able to look a delivery up, and it
  reports `NotSent` only when the channel certainly took nothing. A channel action never carries admin rights.

- `push.ts` owns A2A push notification settings and their delivery queue (`push-store.ts`). Delivery is at least once:
  a duplicate is still possible after a server crash. A claim is a compare-and-swap that moves `nextAt`. Addresses are
  given by callers, so no internal-host approval applies, and tokens and credentials are sealed and never read back. A
  setting records its owner, and `allowed` is asked before each send; the server's `a2a/push.ts` decides both.

- `reranker.ts` is the port that reorders hybrid search hits (`knowledge.reranker`, unset by default), with its adapter
  in `reranker/`. Search must never fail or wait past the timeout because of it.

- `ocr.ts` is the port that reads scanned PDFs and tables (`knowledge.ocr`, unset by default), with its adapter in
  `ocr/`. Only the background indexer calls it, outside the write queue. What it read is stored beside the original and
  is what a reindex splits again.

## Domain modules

`builder.ts` wires domains; a domain's logic lives in its own module: `knowledge-bases.ts`, `toolboxes.ts`
(with the catalog and toolbox audit), `connections.ts` (with OAuth), `triggers.ts` (triggers, integration bindings and
agent keys), `scores.ts` (scorers, judge budget, past-run scoring, feedback, labels and the wiring of sampling),
`agent-tests.ts` (saved test cases, case generation, case runs, trials and the test queue),
`providers.ts` (model providers, their sealed keys and the models built from them), `platform-settings.ts` (the settings
API and what a save checks), `registry-items.ts` (the reusable items: policies, skills, prompt blocks and guardrails,
their versions, labels, maintainers, change requests, skill files and manifest import), `user-secrets.ts` (per-user
secrets: the opened values held in memory, their API and reload), `chat-preferences.ts` (pinned agents),
`memory-api.ts` (the long-term memory API over the guarded store), `agent-definitions.ts` (agent reads, saves, drafts, manifest
import and export, maintainers and removal), `agent-records.ts` (the governance record beside each agent, backfilled on start), `agent-suggestion.ts` (also the suggest call), `agent-preview.ts` (the run
preview and its token estimate), `run-redaction.ts` (the redacting run store), `agent-releases.ts` (publishing, version
reads, label movements, release policy and comparisons), `agent-changes.ts` (change requests against published agent
versions), `release-rule.ts` (separation of duties: once `governance.mode` is `enforce` nobody approves what they built
and shared agents run only approved versions; there is no bypass), `approvals.ts` (one queue over open agent, toolbox
and library reviews, and published versions nobody else has decided), `spend.ts` (spending limits
against what was spent, and who is warned), `autonomy.ts` (probation, the grants that let one reversible tier 2 write
run unasked, and the reversals that take them back; off unless `governance.autonomy.enabled`), `portfolio.ts` (forecast
and real cost per release, and the Admin view of shared agents), `policy-ceiling.ts` (the ceiling API), `plugins.ts` (the wiring of package import and export), `catalog.ts`
(the workspace-scoped tool catalog), `reports.ts` (usage, run audit and the auth and configuration audit exports),
the `marketplace` part of `marketplace.ts`, `agent-compiler.ts` (compiling a saved spec, its routing choices and
delegation refs), `agent-parts.ts` (part resolution, pins and the ceiling), `agent-guardrails.ts` (compiled guardrails
and their credentials), `agent-freeze.ts` (release manifests, resolved and compiled), `compiled-agents.ts` (the compile
cache, recompiling, the engine's live registry and session label routing), `agent-recovery.ts` (rebuilding what a
stored run was accepted with), `admission.ts` (`admitRun`, run rights and agent selection), `agent-access.ts` (agent
rights and workspace boundaries), `run-host.ts` (what the engine asks of the Builder during a run), `inbox.ts` (who sees each waiting request or
result, and the read state of that pointer) and `release-webhooks.ts` (signed publish and label webhooks). The `agent-*` domains take the loaded agent
definitions (`domains/definitions.ts`), which reload replaces in place, because compiling reads the same maps.
Helpers both `builder.ts` and domains use are in `domains/shared.ts`, and lookups over the loaded definitions in
`domains/definitions.ts`. `builder.ts` itself keeps the public types, construction order, the write queue, change
tracking, reload and close. `knowledge-bases.ts` is the pattern:

- `create(deps)` returns the domain's part of `Builder.Info` plus only what compiling and previews read from it.
  `builder.ts` mounts the former and passes the latter on.
- Everything from outside is a field of the `Input` interface: stores, options, and functions for state the Builder
  owns (settings, providers, who uses an item, the write queue, recompiling). The module never reaches into the
  Builder's maps, and functions are read at call time so changes apply without rebuilding it.
- State the domain owns (its compile cache, embedder cache) is created inside `create`.
- Import `Builder` only as a type, so there is no runtime cycle.

## Tests

`bun test` uses the memory store. Set `XONE_TEST_DATABASE_URL` (a server with pgvector) to also run the store tests
against PostgreSQL.

Uploads store passages without vectors and `knowledge-bases.ts` embeds them afterwards, outside the write queue. The
document's `indexing` state is what survives a restart. `test/knowledge.load.ts` measures the exact vector scan.

`knowledge-store/postgres.ts` ranks in SQL what `KnowledgeIndex.rank` ranks in memory: change both together; the parity
test in `test/knowledge.test.ts` compares them.

- Long-term memory is written only through `memory-policy.ts` (guardrails, preference allowlist, retention); consent,
  deletions and expected revisions are checked inside each `memory-store` adapter's write. Background writers take
  `builder.memoryStore`, never the raw adapter.
  `memory-semantic.ts` embeds entries after a write, outside it; the store's `setEmbedding` rechecks revision, status
  and opt-out, and a missing vector is what survives a restart. Hybrid order is `memory-store/search.ts`, shared by
  both adapters.
- Definitions are held in memory, and processes that share the stores follow each other through `change-store.ts`
  (PostgreSQL: `change-store/postgres.ts`). `Builder.create` records every write to a cached store (`trackWrites`); a
  new write method or cached store joins that list and `reload` in `builder.ts`. `Info.sync()` reloads when another
  process wrote, and every queued write syncs first so revision and name checks see what is stored.
