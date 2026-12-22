# Studio, API and database consolidation

Design proposal · 2026-12-21 · Repository snapshot `560ec13` · [Rollout and verification](studio-consolidation-rollout.md)

Keep one application with clear domain boundaries. Share how users discover, edit and release resources,
but keep each resource's validation, permissions and integrity rules with its owner. This is the selected
design direction, not authorization to implement it, change public APIs or migrate data.

## Where duplication matters

The initial review found these examples. The rollout starts with a complete inventory.

| Evidence | Decision |
| --- | --- |
| The [agent](../../apps/studio/app/%28workspace%29/agents/_lib/yaml.ts) and [registry](../../apps/studio/app/%28workspace%29/registry/_lib/yaml.ts) YAML readers are identical. | Share one reader and JSON/YAML detection. Keep schema validation and Markdown front matter specific to the resource. |
| [Studio's agent API wrapper](../../apps/studio/app/%28workspace%29/agents/_lib/manifest-api.ts) sends its own requests despite existing import/export methods in the [contracts client](../../packages/contracts/src/client.ts). | Use Studio's session-aware client. Preserve field errors, attachment names and created-versus-updated results. |
| [Catalog lookup](../../apps/studio/app/%28workspace%29/catalog/_lib/catalog-search.ts) finds the first matching name. | Identify a tool by its source and tool identity. An ambiguous old link must ask the user to choose rather than silently open the wrong tool. |
| The [review queue](../../apps/studio/app/%28workspace%29/reviews/_components/review-queue.tsx) already aggregates two proposal types with [different policies](../../apps/server/src/auth/policy.ts). | Reuse the queue. Show the proposal type and permitted actions rather than introducing a single approval rule. |

## Studio navigation and ownership

Keep Overview as the landing page. The navigation below groups tasks; it does not require renaming API paths or tables.
It builds on the historical [Studio console](studio-console.md) and [tools proposal](studio-tools.md). Use the
[design language and form references](../README.md) for UI behavior.

| Area | Destinations | Boundary |
| --- | --- | --- |
| Build | Agents, Library (Skills, Prompts, Policies, Guardrails), Knowledge (conditional) | Library is the Studio name for reusable registry content. Preserve the [guardrail test bench](../../apps/studio/app/%28workspace%29/registry/_components/guardrail-test-bench.tsx) and its distinct access rules. Knowledge already has a [backend and API](../../README.md#knowledge-bases); a Studio management surface depends on product scope approval. |
| Integrations | Tools (Catalog, Toolboxes, MCP Servers), Connections, Model Providers | Catalog shows available tools. Toolboxes and Model Context Protocol (MCP) servers own their definitions. |
| Operations | Sessions, Reviews, Audit, Usage | A shared audit explorer filters distinct event streams without expanding access or changing retention. |
| Administration | Users, Security, Settings | Platform-wide policy, including the permission ceiling, belongs here. |
| Account | Profile (local gate), Credentials, API Tokens, Security | No Studio Profile route was found at `560ec13`. If scoped, gate the route and nav for local use only, off by default in shared deployments. A hidden nav entry alone is not a gate. Personal security stays separate from platform policy. Credentials are write-only secrets; connections bind them to an authentication scheme. |

Use the same discovery controls in Catalog and the agent editor. The editor must still allow source selection,
tool subsets and toolbox version selectors. A toolbox can preselect its authentication scheme when opening
Connections. The server must check ownership independently of any preselected value.

Share comparison, history, import, download and audit controls in Studio's `app/_components` and pure helpers in
`app/_lib`. Keep feature editors local. Only move an interface into `@xone/ui` when another application uses it.

## API and service boundaries

[Contracts](../../packages/contracts/src/api.ts) own routes and schemas. Studio, Chat and the CLI use the contracts
client. Server middleware authenticates requests; handlers translate HTTP data. Builder services enforce resource
permissions and lifecycle rules. Stores own transactions and persistence. Keep the execution engine independent of Studio.

Split [Builder](../../packages/builder/src/builder.ts) by business responsibility, retaining its public interface as
the composition point. Build owns definitions and consumes published Integration refs and Platform settings. Integrations
owns tool sources and bindings and uses Platform identity, secrets and egress policy. Runtime consumes resolved,
pinned definitions and bindings through ports; it does not depend on Studio or storage layout. Governance owns review
and release records and calls domain validation and candidate tests before release. Platform owns identity,
credentials and settings; wire cross-domain calls at the composition point rather than adding service cycles.

For versioned resources, distinguish **save draft → validate → review when required → publish → promote**.
A draft is editable. Publishing creates an immutable version and can also move `production` when `registry.autoPromote`
allows it; saving an agent draft does neither. Preserve the [legacy agent save behavior](../../apps/server/src/handlers/agent.ts):
it still publishes changed content. Versioned registry creates and edits also publish changed content; `autoPromote`
controls moving `production`, not whether these writes create history. See the
[compatibility matrix](studio-consolidation-rollout.md#api-lifecycle-compatibility).

**Runtime selection differs from publication.** The [default agent selector](../../packages/builder/src/builder.ts#L4545)
uses the draft until the first version exists, then follows `production`. Editing an unpublished agent can therefore
change the next ordinary run without publishing or moving a label.

For agents and label-selected registry parts, rollback moves a label to a prior version. By contrast, normal
[guardrail compilation](../../packages/builder/src/builder.ts#L4495) reads the current item, even with `autoPromote`
off. Moving a guardrail label back does not restore its previous runtime rules. The [promotion test gate](../../packages/builder/src/builder.ts#L3353)
skips guardrails and MCP servers. Toolbox rollback instead publishes a **new
patch release** from older published content ([Builder](../../packages/builder/src/builder.ts#L7540)); never model it as
a label move. The [toolbox schema](../../packages/contracts/src/toolbox.ts) takes precedence over the `studio-tools` sketch.

Toolbox draft approval requires recent administrator authentication and a matching draft version and hash. Change requests
retain maintainer checks, non-admin author separation, revision and hash checks, and rebase requirements.
One review screen must not make those operations interchangeable.

## Database: share the lifecycle, keep specialized records

The [agent](../../packages/builder/src/agent-store/postgres.ts), [registry](../../packages/builder/src/registry-store/postgres.ts)
and [toolbox](../../packages/builder/src/toolbox-store/postgres.ts) stores have related but distinct histories.
Target these logical tables, subject to a separate schema review:

| Proposed table | Responsibility and invariant |
| --- | --- |
| `config_resource` | Stable ID, kind and ownership. Preserve each kind's naming and uniqueness rules. |
| `config_draft` | Editable definition and revision. Reject a write based on a stale revision. |
| `config_version` | Immutable snapshots, unique by resource and version. Preserve content hashes and authorship. |
| `config_label` | Named pointer to a version of the same resource. Detect concurrent moves. |
| `config_release` | Append-only record of promotions and rollbacks, including actor and target. |

Consider agents, skills, prompts, policies and guardrails first. The [registry contract](../../packages/contracts/src/registry.ts#L15)
includes guardrails as a versioned item ([stored shape](../../packages/contracts/src/registry.ts#L175)); preserve their spec,
test path, ordered platform/agent selection and exact run pins. Include toolbox lifecycle data only if its guarantees survive the
mapping. Keep attachments, tests, tool snapshots, reviews, MCP baselines, credentials, identity, runtime events,
knowledge, memory and audit records in their specialized stores. Never copy secret values into snapshots.

Separate stores avoid migration cost but repeat lifecycle logic. A generic JSON table loses domain constraints.
The hybrid model costs more to migrate and may add joins. Reject a resource's migration if integrity, rollback or
query performance cannot be demonstrated. Shared Studio and API work does not depend on moving any rows.
