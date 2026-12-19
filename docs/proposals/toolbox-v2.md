# Proposal: Toolbox v2, easier to define, manage, version and contribute

Status: draft for discussion, 2026-12-19. Builds on `studio-tools.md` (the current toolbox design) and keeps its
security decisions and the "no custom code" decision in `phase5-custom-code-decision.md`.

## Summary

Today's toolbox is a solid, secure core: immutable versions, definition hashes, pins, review and an egress-restricted
HTTP runtime. It is hard to use at scale for four reasons:

1. **Two models for one job.** API/native tools live in versioned toolboxes. MCP servers live in the unversioned
   registry with a separate drift review. Agents reference them in two different ways (`ToolboxRef` vs `McpRef`).
2. **Versions are numbers with no meaning.** Agents pin an exact integer, so every fix to a toolbox means editing every
   agent by hand, and nobody can tell a breaking change from a typo fix.
3. **Credentials are part of the definition and belong to one person.** A source binds `secret → header`, resolved
   against the version owner's secrets. There is no OAuth, no per-end-user connection, and no other auth location.
4. **Only the owner can change a toolbox.** A contributor cannot propose a fix to someone else's toolbox. Work lives
   only in the database and UI, so there is no way to diff, export, review in git, or move a toolbox between installs.

The proposal: **one toolbox model for every source, a portable manifest, semantic versions computed from the
definition diff, agents pinned to ranges with a resolved lock, credentials moved out of the definition into
connections, and change requests that anyone can open.** Each piece follows an existing standard (MCP, OpenAPI with
Overlay, semver and lock files, Arazzo for later workflows) so we adopt conventions instead of inventing them.

## 1. Where we are

| Area           | Today                                                                                                                                                             | Where                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Definition     | `Toolbox.Spec { name, description, category, prefix, enabled, sources[] }`, sources `api` or `native`                                                             | `packages/contracts/src/toolbox.ts`                   |
| HTTP operation | name, description, method, path, JSON Schema `parameters`, fixed query, top-level `select`, `risk`                                                                | same                                                  |
| Arg mapping    | Implicit: `{x}` fills the path; the rest goes to query for GET/DELETE and to a JSON body otherwise. No header params, no query on POST, no nested body, JSON only | `packages/tools/src/http-operation.ts` `buildRequest` |
| Auth           | `Credential { secret, header, prefix, host, scheme }` inside the source; resolved against the version owner's secrets, env fallback for admin/legacy              | `toolbox.ts`, `packages/builder/src/secrets.ts`       |
| Versions       | Draft + immutable published versions (integer), hash, snapshots per tool, rollback = new version with old content                                                 | `packages/builder/src/toolbox-store.ts`               |
| Pinning        | Agent `ToolboxRef { toolbox, version: int, tools? }`                                                                                                              | `packages/contracts/src/agent-spec.ts`                |
| MCP            | Registry item `kind: mcp`, not versioned; discovered tools reviewed against a baseline (`approved/changed/pending`); `McpRef` has no version                      | `registry.ts`, `mcp-review.ts`                        |
| Contribution   | Owner or admin edits; contributor-owned drafts go through review; any save supersedes the pending review                                                          | `packages/builder/src/access.ts`, `toolbox-review.ts` |
| OpenAPI        | One-shot import copies operations into the draft; the link to the source document is lost                                                                         | `packages/builder/src/toolbox-openapi.ts`             |
| Tests          | Ad hoc test runs stored as records; no saved test cases that run on submit                                                                                        | `Toolbox.TestRecord`                                  |

Keep: immutable versions, hashes, `ToolPin`, the egress and redaction rules, confirmation tokens for write tests,
review-before-publish for contributors, prefix immutability.

## 2. What other platforms and standards do

| Source                                              | What it gets right                                                                                                                                                           | What we take                                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **MCP tools spec** (2025-11-25, 2026-07-28)         | `inputSchema` + `outputSchema`, `title`, annotations `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` (untrusted unless the server is trusted)           | Operation fields line up with MCP so one definition can be served as MCP and read from MCP             |
| **MCP Registry `server.json`**                      | A manifest with `name`, `version`, `packages[]` and `remotes[]`; semver recommended, version ranges forbidden in published entries, the server version is the release number | Manifest shape: one file, one version for the whole toolbox                                            |
| **MCP Server Cards** (SEP-2127) + `server/discover` | Pre-connection discovery document describing a server                                                                                                                        | Later: publish a card for each toolbox when Xone serves toolboxes as MCP                               |
| **OpenAPI 3.x + Overlay 1.0**                       | Overlays are repeatable, non-destructive edits to a spec: rename, hide, rewrite descriptions without forking the spec                                                        | Keep the OpenAPI document linked; store our curation as an overlay so re-sync works                    |
| **Arazzo 1.x**                                      | Declarative multi-step API workflows; argued as the right granularity for agents (intent instead of raw endpoints)                                                           | Later: composite tools without custom code                                                             |
| **Speakeasy Gram / Stainless MCP generation**       | Toolsets curated from OpenAPI with `x-` extensions controlling names, descriptions and which operations become tools                                                         | `x-xone-*` overlay keys, curation over generation                                                      |
| **Composio**                                        | Toolkits are versioned; an _auth config_ per app and a _connected account_ per user; direct execution must name a toolkit version                                            | Split definition from credentials: auth schemes in the toolbox, connections per user or shared         |
| **Arcade**                                          | Tools act with the end user's own authorization; pre/post call hooks for policy                                                                                              | Per-user connection mode; our permission engine already plays the hook role                            |
| **Dify plugins**                                    | `manifest.yaml` + provider YAML; `credentials_for_provider` declares the fields a user fills in; `oauth_schema` for OAuth                                                    | Declare credential _requirements_, not values, in the definition                                       |
| **n8n nodes**                                       | "Light versioning": one node carries several versions; old workflows keep the old behavior                                                                                   | Agents keep working on old versions; deprecation instead of deletion                                   |
| **Terraform / npm / Cargo**                         | Semver ranges in config plus a lock file with exact resolved versions and hashes                                                                                             | Agents declare a range; each compile records the resolved version and hash (we already have `ToolPin`) |
| **Agent Skills (SKILL.md)**                         | A folder with one human-readable file plus resources; portable between products; small validator                                                                             | Manifest is readable and reviewable in a PR; ship a validator                                          |

## 3. Principles

1. **One model.** Every tool an agent can call comes from a toolbox version, whatever the source.
2. **Definition is data, credentials are not.** A published version contains no secret names tied to a person, so
   it can be shared, exported and reused.
3. **Versions mean something.** The server computes the bump from the diff; humans do not guess.
4. **Pin a range, record the exact.** Agents get fixes automatically within a compatible range; every run still
   records the exact version and hash.
5. **Anyone can propose, maintainers decide.** Contribution is a change request, never a direct edit of someone
   else's toolbox.
6. **Files are an interchange format, not a source of truth.** Manifests go in and out through the API. The database
   stays the store, which keeps the rule that agents and their parts are data created through the API.
7. **Follow the standard when one exists** (MCP field names, OpenAPI/Overlay, semver).

## 4. Proposed model

### 4.1 Toolbox, sources, connections

```
Toolbox (head: id, name, prefix, maintainers[], visibility, channels)
 └─ Version (semver, immutable, hash, changelog, deprecated?)
     ├─ sources[]: api | openapi | native | mcp
     │    └─ operations / tools (model-facing definitions)
     ├─ auth[]: declared auth schemes (requirements only)
     └─ tests[]: saved test cases
Connection (per toolbox auth scheme, owned by a user or the org; holds secret refs / OAuth tokens)
Agent ToolboxRef → toolbox + version range (+ channel), tools subset, connection mode
```

**New source kinds**

- `openapi`: a stored OpenAPI document (by file ID and hash) plus an **overlay** of curation (which operations, names,
  descriptions, risk, response selection). Re-sync uploads a new document, re-applies the overlay and shows the diff.
  The compiled operations are the same `HttpOperation` the runtime runs today. The `api` source stays for hand-written
  operations.
- `mcp`: moves the registry MCP server into a toolbox source: `{ type: "mcp", transport, tools?: allowlist }`.
  Publishing a version snapshots the discovered tool definitions and hashes them, the way API operations are
  snapshotted today. Remote drift becomes "a new draft is available" with a diff, instead of a separate review state
  machine. Runs only use snapshotted definitions; a tool whose live definition no longer matches its snapshot is
  refused (as `McpReview.changed` does today).

The registry keeps `policy`, `skill` and `prompt`. `McpRef` is deprecated and migrated (see section 7).

### 4.2 Operation v2

Aligned with MCP field names so the same definition serves both directions.

```yaml
- name: get_order
  title: Get order
  description: Look up one order by its ID.
  method: GET
  path: /orders/{order_id}
  parameters:                         # JSON Schema the model sees (unchanged concept)
    type: object
    properties:
      order_id: { type: string }
      expand:   { type: array, items: { type: string, enum: [items, customer] } }
    required: [order_id]
  bind:                               # NEW: explicit mapping; default stays the current implicit rule
    order_id: path
    expand: { in: query, style: form, explode: false }
  output:                             # NEW: optional outputSchema + response shaping
    schema: { $ref: "#/components/schemas/Order" }
    select: [id, status, total, items[*].sku]   # paths, not only top-level fields
  risk: read                          # still the source of truth; annotations derived from it
  idempotent: true                    # NEW → idempotentHint; allows retries for non-GET
  examples:                           # NEW: shown to the model on demand and used as test seeds
    - arguments: { order_id: "ord_123" }
  deprecated: false                   # NEW: still callable, hidden from new agent pickers
```

`bind` supports `path`, `query`, `header` (not reserved or credential headers), `body` (whole or a JSON pointer) and
`form` (urlencoded). Without `bind` the current implicit rule applies, so existing operations compile unchanged.
Annotations sent to the model and exported over MCP come from `risk` and `idempotent`: `read → readOnlyHint`,
`destructive → destructiveHint`, `openWorldHint: true` for every HTTP source.

### 4.3 Auth schemes and connections

Today `credentials[]` puts a secret name inside the source. Split it in two:

**In the toolbox version (requirements, no values):**

```yaml
auth:
  - id: orders_key
    type: apiKey # apiKey | bearer | basic | oauth2
    in: header # header | query
    name: X-Api-Key
    hosts: [api.orders.example.com]
  - id: orders_oauth
    type: oauth2
    flow: authorizationCode # authorizationCode | clientCredentials
    authorizationUrl: https://auth.example.com/authorize
    tokenUrl: https://auth.example.com/token
    scopes: [orders.read, orders.write]
    hosts: [api.orders.example.com]
```

The scheme keeps the current exact host + scheme binding. OAuth client ID and secret live in an org-level connection,
never in the version.

**Connections (new resource, outside the version):** a connection satisfies one auth scheme of one toolbox. It is
owned by a user (`personal`) or by the org (`shared`, admin-managed). Secrets stay in the existing encrypted secret
store; OAuth tokens are stored the same way and refreshed at the edge that sends the request.

**On the agent:**

```json
{ "toolbox": "tbx_…", "version": "^1.4", "auth": { "orders_oauth": "per-user" } }
```

- `shared`: every run uses the org connection (today's behavior, minus the tie to the version owner).
- `per-user`: each run uses the connection of the user who started it. With no connection, the first call pauses the
  run with an event that asks the user to connect (this needs a new event type, handled in Chat's `run-state.ts`),
  the same way a permission ask pauses it now.

Security rules stay as they are: contributors resolve only their own secrets, env names only for admin toolboxes,
redaction covers every resolved value, values are never returned.

### 4.4 Versioning

- **Semver per toolbox**, starting at `1.0.0` for each toolbox migrated with a published version. Integer revisions
  stay internally as build numbers so nothing that stores them breaks.
- **The server computes the bump** by diffing the compiled tool snapshots of the draft against the latest published
  version:

  | Change                                                                                                                                                         | Bump      |
  | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
  | Tool removed or renamed; new required parameter; parameter type narrowed or enum value removed; `risk` raised; auth scheme added or changed; base host changed | **major** |
  | New tool; new optional parameter; enum value added; output field added; `risk` lowered                                                                         | **minor** |
  | Description, title, examples, limits within bounds, output selection widened                                                                                   | **patch** |

  The publisher may bump higher than computed, never lower. The diff and the bump are shown in Studio and in the
  review.

- **Agents pin a range**: `"1.4.2"` (exact, today's behavior), `"~1.4"` (patches) or `"^1.4"` (compatible, the
  default for new agents). A channel (`stable`, `beta`) can be used instead of a range for testing.
- **Resolution happens at compile**, so a new compatible version applies to the next run without editing agents. Every
  run already records `ToolPin { toolboxID, toolboxVersion, definitionHash }`; that is the lock file. Studio's "Used by"
  view shows, per agent, the range and what it currently resolves to.
- **Deprecate and yank instead of delete.** A deprecated version still resolves but warns; a yanked version is skipped
  by range resolution (exact pins still work, with a warning) and is the tool for a bad release. Rollback becomes
  "yank the bad version" or "publish a patch from older content", both explicit.

### 4.5 Contribution: change requests

Replace "only the owner edits" with a pull-request flow on top of the existing draft and review records:

- A toolbox has **maintainers** (users), not one owner. The current owner becomes the first maintainer.
- **Any contributor can open a change request** against a published version: a private draft based on version X.
  The maintainers' own draft is just a change request they own.
- A change request shows the semver bump, the tool-definition diff (Studio already has `toolbox-diff.ts`), and the
  result of its **checks**: validation, lint, and saved test cases.
- A change request is approved by a maintainer other than its author, or by an admin, to publish. A change request
  based on an old version must be rebased (a three-way merge of specs, conflicts shown per field) before it can publish.
- Saving no longer supersedes the review silently: the review is bound to a revision of the change request and shows
  "changed since review".
- **Fork** creates a new toolbox (new prefix) from any visible version, for when a team needs a variant.
- **Visibility**: `private` (maintainers), `org` (anyone can use and propose), later `public` if Xone ever has a shared
  catalog.

### 4.6 Tests and lint as part of a version

- **Saved test cases** live in the version: arguments plus assertions (status class, output matches `output.schema`,
  JSON path equals or exists). Read-only cases run automatically on submit; write and destructive cases keep the
  current confirmation-token flow and run only when a maintainer confirms.
- **Recorded fixtures** (redacted response captured from a live test) let checks run without calling the live API.
- **Lint** for model-facing quality: description present and not just the name, every parameter described, strict
  schema (`additionalProperties: false`), no free-form URL or header parameters, name length, total tool count of an
  agent. Lint warnings never block; errors do.

### 4.7 Manifest and CLI

One YAML or JSON file, versioned by its own `apiVersion` so the format can evolve:

```yaml
apiVersion: xone.dev/toolbox/v1
name: orders
prefix: orders
title: Orders API
description: Read and update customer orders.
category: commerce
version: 1.4.0 # ignored on import; the server computes the next version
auth:
  - { id: orders_key, type: apiKey, in: header, name: X-Api-Key, hosts: [api.orders.example.com] }
sources:
  - type: openapi
    id: orders
    document: ./orders.openapi.json
    overlay: ./orders.overlay.yaml # OpenAPI Overlay 1.0 with x-xone-* keys
  - type: native
    tools: [get_current_time]
tests:
  - operation: get_order
    arguments: { order_id: ord_test_1 }
    expect: { status: 2xx, matchesOutputSchema: true }
```

- `GET /api/toolboxes/:id/export?version=` returns the manifest (plus referenced documents as a zip).
- `POST /api/toolboxes/import` with a manifest creates or updates a draft or change request. It never publishes.
- A small CLI over the existing `Client` (`xone toolbox validate | diff | push | pull | test`) lets teams keep
  manifests in a git repo and push them from CI with a bearer token. The database stays the store; git is optional.

### 4.8 Later: composite tools and Xone as an MCP server

- **Composite tools** (Arazzo-shaped): a declarative sequence of operations from the same toolbox with input/output
  mapping and success criteria, compiled into one tool. No code, so it fits the phase 5 decision. Only after the
  pieces above ship and a real use case asks for it.
- **Serve toolboxes over MCP**: because operation fields match MCP, a published toolbox version can be exposed as a
  Streamable HTTP MCP endpoint with a Server Card, so other agent products can use Xone-managed tools under the same
  permission, approval and audit rules.

## 5. API sketch

All shapes start in `packages/contracts`; every route is classified in `apps/server/src/auth/policy.ts`.

| Route                                                                      | Purpose                                                          |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `POST /api/toolboxes/import`, `GET /api/toolboxes/:id/export`              | Manifest in and out                                              |
| `GET /api/toolboxes/:id/versions/:a/diff/:b`                               | Tool-level diff plus computed bump                               |
| `POST /api/toolboxes/:id/changes`                                          | Open a change request (from a version)                           |
| `GET/PUT /api/toolboxes/:id/changes/:changeID`                             | Edit a change request (optimistic `expectedRevision`)            |
| `POST /api/toolboxes/:id/changes/:changeID/checks`                         | Run validation, lint and read-only tests                         |
| `POST /api/toolboxes/:id/changes/:changeID/{submit,approve,reject,rebase}` | Review flow (approve publishes)                                  |
| `POST /api/toolboxes/:id/versions/:version/{deprecate,yank}`               | Lifecycle                                                        |
| `PUT /api/toolboxes/:id/maintainers`                                       | Maintainers and visibility                                       |
| `GET/POST/DELETE /api/connections`                                         | Personal and shared connections; OAuth start and callback routes |
| `POST /api/toolboxes/:id/sources/:sourceID/sync`                           | Re-read an OpenAPI document or MCP server into a new draft       |

`AgentSpec.ToolboxRef.version` accepts `number | string` (exact number for old specs, a semver or range string for new
ones). `McpRef` is still read but no longer accepted on create.

## 6. Studio changes

- Toolbox page tabs: **Overview** (versions, channels, used by), **Definition** (sources, operations, auth),
  **Tests**, **Changes** (open change requests with checks and diff), **Settings** (maintainers, visibility).
- Agent editor: version picker shows ranges with "resolves to 1.6.2"; auth picker per scheme (shared / per user).
- Catalog: filter by toolbox, source kind, risk; deprecated tools marked.
- New **Connections** page next to Secrets: my connections and, for admins, shared ones.
- Chat: a "Connect <toolbox>" card when a per-user connection is missing.

## 7. Migration

Every change is a new step at the end of each store's `STEPS`; no shipped step is edited.

1. Each toolbox with published versions: versions are numbered `1.0.0`, `1.1.0`, … in order (minor bumps, since we
   cannot tell breaking changes after the fact); the integer stays as the build number. Draft-only toolboxes start
   at `0.1.0` on first publish.
2. Existing agent refs with an integer version keep resolving to exactly that version.
3. Each source `credentials[]` entry becomes an `auth` scheme (`apiKey`, header) plus a `shared` connection owned by
   the version owner using the same secret name, so runs resolve the same value as today.
4. Each registry MCP item becomes a toolbox with one `mcp` source, same prefix, published as `1.0.0` from its approved
   baselines; agent `McpRef`s are rewritten to exact `ToolboxRef`s carrying the same tool allowlist. The old registry
   routes answer for one release with a deprecation note, then go.
5. The current owner becomes the first maintainer; ownerless legacy toolboxes get the admins as maintainers.

## 8. Delivery plan

| Phase                                 | Scope                                                                                                                  | Why first                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **1. Versioning**                     | Semver, computed bump and diff route, ranges on `ToolboxRef`, resolve at compile, deprecate/yank, Studio "resolves to" | Removes the biggest daily toil (editing every agent after each fix) with no new security surface |
| **2. Manifest**                       | Export/import, `apiVersion`, validator, CLI (`validate`, `diff`, `push`, `pull`)                                       | Unlocks git review and moving toolboxes between installs                                         |
| **3. Change requests**                | Maintainers, change requests, checks, saved test cases, lint, rebase, fork                                             | Opens contribution without weakening review                                                      |
| **4. Operation v2 + OpenAPI overlay** | `bind`, output schema and path selection, examples, idempotent, `openapi` source with overlay and re-sync              | Makes more real APIs definable without workarounds                                               |
| **5. Auth and connections**           | Auth schemes, shared and personal connections, OAuth 2 (auth code, client credentials), per-user runs, connect event   | Largest security change; needs its own review like phase 4 auth                                  |
| **6. MCP as a source**                | `mcp` source, snapshots and drift as drafts, migrate registry MCP items and `McpRef`                                   | Unifies the model; depends on 1 and 3                                                            |
| **7. Later**                          | Composite tools, toolboxes served over MCP with Server Cards                                                           | Only with a named use case                                                                       |

**Phase 1 decisions** (so later children follow them): new agents default to the caret range `^x.y`; raising an
operation's `risk` is always a major bump, so no version range ever crosses a risk increase.

## 9. Alternatives considered

- **Keep integer versions and add "update all agents" in Studio.** Cheaper, but still edits every agent spec and still
  cannot tell breaking changes apart. Rejected.
- **Git as the source of truth (toolboxes loaded from a repo at boot).** Conflicts with "agents and their parts are
  data created through the API", needs a sync daemon and loses the review flow in Studio. The manifest + CLI gives the
  benefit without that cost.
- **Adopt `server.json` directly as our manifest.** It describes how to install or reach an MCP server, not curated
  HTTP operations, credentials requirements or tests. We align field names and can export one later, but need our own
  schema.
- **Adopt an integration platform (Composio, Arcade, Nango) for auth and catalog.** Fast for common SaaS apps, but
  moves credentials and egress to a third party and does not cover internal APIs. It can still be added as an MCP
  source once phase 6 lands.
- **Generate one tool per OpenAPI operation automatically.** Large tool lists hurt model accuracy; curation with an
  overlay keeps the benefit of the spec without that cost (same reasoning as `studio-tools.md`).

## 10. Open questions

1. **Decided:** the default range for new agents is `^x.y` (more automatic), since a major bump is computed, not
   guessed.
2. **Decided:** no range ever crosses a `risk` increase. Raising `risk` is always a major bump, so a compatible range
   never includes it.
3. Per-user OAuth for background or scheduled runs with no interactive user: fail, or fall back to shared? Proposal:
   fail with a clear error unless the agent allows the shared connection explicitly.
4. **Decided.** Who may approve a change request: a change request is approved by a maintainer other than its
   author, or by an admin.
5. **Decided.** Retention for saved fixtures and test records (README already notes `toolbox_test` grows without
   bound): test records and recorded fixtures of unpublished revisions are kept 90 days; those bound to a published
   version are kept with the version. Pruning itself is a later issue.

## Sources

- MCP tools spec: https://modelcontextprotocol.io/specification/latest/server/tools ; schema 2026-07-28:
  https://modelcontextprotocol.io/specification/2026-07-28/schema ; changelog:
  https://modelcontextprotocol.io/specification/latest/changelog
- MCP Registry versioning and remotes: https://modelcontextprotocol.io/registry/versioning ,
  https://modelcontextprotocol.io/registry/remote-servers
- MCP Server Cards (SEP-2127): https://modelcontextprotocol.io/seps/2127-mcp-server-cards
- Arazzo: https://spec.openapis.org/arazzo/latest ; Overlay and Arazzo overview:
  https://zuplo.com/blog/openapi-arazzo-overlay-specifications-guide
- Composio vs Arcade: https://composio.dev/blog/composio-vs-arcade , https://arcade.dev/compare/arcade-vs-composio/ ,
  Composio docs: https://docs.composio.dev/llms-full.txt
- Dify tool plugins and manifest: https://docs.dify.ai/en/develop-plugin/dev-guides-and-walkthroughs/tool-plugin ,
  https://docs.dify.ai/en/develop-plugin/features-and-specs/plugin-types/plugin-info-by-manifest
- n8n node versioning: https://docs.n8n.io/integrations/creating-nodes/build/reference/node-versioning
- Agent Skills: https://agentskills.io/ , https://github.com/agentskills/agentskills
