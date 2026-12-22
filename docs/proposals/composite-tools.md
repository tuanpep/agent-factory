# Design: composite tools

Status: design, nothing built. Written 2026-12-21 for phase 7 of
[toolbox-v2.md](toolbox-v2.md), named use case
[the employee flight-booking agent](../usecases/flight-booking.md). The design adds no custom code and keeps the
phase 5 [no-custom-code decision](phase5-custom-code-decision.md).

## Summary

A composite tool is a declarative, Arazzo-shaped sequence of operations from one toolbox version, compiled into one
ordinary `Tool.Info` named `<prefix>_<name>`. It lets the model call an intent ("rebook this trip") instead of
choosing and stitching together raw operations itself, while keeping the engine's permission, approval, redaction,
audit, pin and recovery boundaries unchanged.

The definition is data in `Toolbox.Spec`:

- an ordered list of steps, each calling one base operation or tool of the same toolbox;
- explicit input mapping from the composite's arguments and earlier step outputs into each step's arguments;
- optional per-step success criteria over the step's status and output;
- an optional output mapping and JSON Schema for the composite's result.

This note defines the contract, builder and runtime shape. The first implementation adds contracts, validation,
compilation, execution, versioning and tests; Studio editing and saved composite test fixtures follow once the
runtime shape is proven.

## Why

The flight-booking use case needs several deterministic operations in a fixed order:

- search fares for a route and date, then read the fare rules for the best offer;
- load a booking, search alternatives, then change it;
- check a traveler profile, hold a fare, then book it.

Today the model must call each operation in sequence, repeat identifiers between calls, and decide when a step
failed. That spends steps and invites mistakes in mapping. A composite makes the sequence, the mappings and the
success conditions one reviewed definition. Policy judgement and approvals stay where they are: skills and prompts
for the travel policy, the engine's permission gate for `ask` on a write or destructive call, and subagents for
independent checks.

## Contract

The shapes start in `packages/contracts/src/toolbox.ts`, next to `HttpOperation`, so server, builder, Studio and
manifests agree. They use Zod strict objects and the existing `OperationName`, `Category`, `Assertion`, `Example`
and JSON Schema subset.

```ts
/** One value mapped into a step input or composite output. */
export const Value = z.union([
  z.strictObject({ const: z.unknown() }),
  /** JSONPath subset starting with `$`, such as `$.origin` or `$` for the whole composite input. */
  z.strictObject({ input: z.string().min(1) }),
  /** Path into an earlier step's output; omitted path means the whole output. */
  z.strictObject({ step: z.string().min(1), output: z.string().min(1).optional() }),
  /** HTTP response status of an earlier API/OpenAPI step. Rejected for other source kinds. */
  z.strictObject({ step: z.string().min(1), status: z.literal(true) }),
])

export const StepID = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and _")
  .max(32)

export const CompositeStep = z.strictObject({
  id: StepID,
  /** Local operation/tool name in the same toolbox: API operation, native tool or MCP remote tool name. */
  operation: z.string().min(1),
  description: z.string().min(1).optional(),
  /** Target operation arguments; every key is one argument of `operation`. */
  input: z.record(z.string().min(1), Value).default({}),
  successCriteria: z.array(Assertion).default([]),
})

export const Composite = z.strictObject({
  name: OperationName,
  title: z.string().min(1).optional(),
  description: z.string().min(1),
  parameters: z.record(z.string(), z.unknown()).default(emptyObjectSchema()),
  steps: z.array(CompositeStep).min(1).max(20),
  /** Mapped result object. Omitted returns the last step's output unchanged. */
  output: z.record(z.string().min(1), Value).optional(),
  outputSchema: JsonSchema.Info.optional(),
  /** Whole composite call; each step keeps its source's own timeout. */
  timeoutMs: z.number().int().positive().max(300_000).default(30_000),
  category: Category.optional(),
  examples: z.array(Example).optional(),
  deprecated: z.boolean().optional(),
})
```

`Toolbox.Spec` gains `composites: z.array(Composite).default([])`. There is no `risk`, `trust`, `idempotent` or
`effect` field on a composite: all four are derived from its steps (see Runtime). A composite's `parameters` use the
same strict JSON Schema subset as `HttpOperation.parameters`; `outputSchema` uses the same subset as
`HttpOperation.output.schema`. `Toolbox.Assertion.status` is widened from a status class to
`StatusClass | integer 100..599` so a criterion can require `200` exactly; existing saved test cases keep working.

### Example: rebooking in the flight-booking toolbox

Assume a travel toolbox whose API source has operations `get_booking`, `search_flights` and `change_booking`.
`change_booking` has risk `write`; the others are `read`.

```json
{
  "name": "rebook_flight",
  "description": "Change an existing flight booking to the cheapest matching alternative.",
  "parameters": {
    "type": "object",
    "additionalProperties": false,
    "required": ["bookingID", "departDate"],
    "properties": {
      "bookingID": { "type": "string", "description": "Existing booking identifier." },
      "departDate": { "type": "string", "description": "New departure date, YYYY-MM-DD." }
    }
  },
  "steps": [
    {
      "id": "booking",
      "operation": "get_booking",
      "input": { "booking_id": { "input": "$.bookingID" } },
      "successCriteria": [{ "status": 200 }, { "path": "$.status", "equals": "CONFIRMED" }]
    },
    {
      "id": "alternative",
      "operation": "search_flights",
      "input": {
        "origin": { "step": "booking", "output": "$.itinerary.origin" },
        "destination": { "step": "booking", "output": "$.itinerary.destination" },
        "departDate": { "input": "$.departDate" },
        "cabin": { "const": "economy" }
      },
      "successCriteria": [{ "path": "$.offers[0].fareId", "exists": true }]
    },
    {
      "id": "change",
      "operation": "change_booking",
      "input": {
        "booking_id": { "input": "$.bookingID" },
        "fare_id": { "step": "alternative", "output": "$.offers[0].fareId" }
      },
      "successCriteria": [{ "status": 200 }]
    }
  ],
  "output": {
    "pnr": { "step": "change", "output": "$.pnr" },
    "price": { "step": "change", "output": "$.price" }
  },
  "outputSchema": {
    "type": "object",
    "additionalProperties": false,
    "required": ["pnr", "price"],
    "properties": {
      "pnr": { "type": "string", "description": "New booking reference." },
      "price": { "type": "number", "description": "Total fare charged." }
    }
  }
}
```

The composite's derived risk is `write` because `change_booking` is `write`, so the permission policy sees
`travel_rebook_flight` as a write tool and asks before running any step. The policy can add `travel_rebook_flight`
to `noRemember`. The travel policy skill still decides whether the change is allowed; the composite only removes
the mechanical search-then-change round trips once the traveler confirms.

## Semantics

### Naming and selection

- A composite compiles to `${prefix}_${composite.name}`. Its tool name must not collide with any compiled base tool
  of the same toolbox, including native tools whose names are not prefixed.
- Steps name a base operation/tool of the same toolbox version by its local name, the same name an agent uses in
  `ToolboxRef.tools` and the catalog exposes in `operations`: API/OpenAPI operation `name`, native tool name, or
  MCP `remoteName` (falling back to tool name when no remote name is recorded).
- A step cannot call a composite. No nesting means no cycles, one flat reviewable risk surface, and one permission
  decision per call.
- Agents select a composite like any other toolbox tool: by omitting `tools` or listing its local name. The
  toolbox catalog and `Summary.publishedOperations` include composite names so pickers and `ToolboxRef.tools` work
  without a special case.

### Input mapping and paths

- Paths use the existing JSONPath subset from `Toolbox.Assertion.path`: `$`, `$.field`, `$['field']`, `$[0]`.
  `$` is the whole value.
- `{ "input": "$.origin" }` reads the composite argument object after its strict schema validation.
- `{ "step": "id", "output": "$.offers[0].fareId" }` reads an earlier step's redacted output. `{ "step": "id" }`
  with no `output` (or `$`) returns the whole output.
- For `output` references: if the step output is valid JSON, `$` returns the parsed value and a path resolves inside
  it; if the output is not JSON, `$` returns the raw string and any deeper path fails. A deeper path on non-JSON
  output is a `Tool.Error` naming the step and path.
- `{ "step": "id", "status": true }` returns the HTTP status number of an earlier API/OpenAPI step.
- `{ "const": value }` copies a literal JSON value. `{ "input": "$" }` passes the whole composite input object.
- Every mapping key must resolve. There is no conditional mapping or default in the first version; optional target
  arguments are simply omitted from the mapping. A missing path fails the composite before that step runs.
- Step references must point to an earlier step id. Forward and self references are validation errors.

### Success criteria

- A step succeeds when its base tool returns without error and every `successCriteria` entry passes. Non-2xx HTTP
  responses already fail through `HttpOperation` before criteria run; an exact `status` criterion distinguishes
  success codes such as `200` versus `202`.
- Criteria reuse `Toolbox.Assertion`: `status`, `matchesOutputSchema`, and `path` with `exists` or `equals`.
  `status` and `matchesOutputSchema` are checked as in saved toolbox tests. `status` on a non-HTTP step is a
  validation error; `matchesOutputSchema` requires the base tool to expose an output schema.
- The first failed step stops the composite. The tool returns a redacted `Tool.Error` naming the step id, its
  operation and the failed criterion or error. Partial step outputs are not returned to the model.
- There are no branches, loops, retries, `onFailure` transitions or compensation steps. A composite is not a
  transaction: if a write step succeeded before a later step failed, that earlier side effect remains. Authors put
  reads and checks before writes and describe recovery in the tool description.

### Output

- With `output` omitted, the composite returns the last step's redacted output string unchanged.
- With `output`, the runtime builds a JSON object from the mapping and returns `JSON.stringify(object)`.
- With `outputSchema`, the runtime validates the JSON result against the same schema subset as HTTP output schemas
  before returning it. An omitted `output` with an `outputSchema` requires the last step's output to be JSON.

### Limits

- Steps run strictly sequentially in declaration order. There is no parallel execution.
- Maximum 20 steps per composite, 300,000 ms total timeout, default 30,000 ms.
- A composite may use only base tools from the same toolbox version. Cross-toolbox orchestration stays in the model
  or a future issue.

## Builder

### Validation

Validation runs on save, on change-request checks and before publish, returning `FieldError` paths such as
`["composites", 0, "steps", 1, "operation"]`:

- composite names match `OperationName`, are unique among composites and compile to a tool name that does not
  collide with a base tool;
- `parameters` and `outputSchema` compile with the shared JSON Schema subset;
- steps are non-empty, at most 20, with unique ids;
- each step `operation` resolves to a compiled base tool of the same toolbox version, never another composite;
- every mapped input key exists in the target tool's parameter properties and every required target parameter is
  mapped; mapping paths are syntactically valid;
- `{ input }` paths start at a declared composite parameter; `{ step, output }` and `{ step, status }` point to an
  earlier step; `status` is allowed only when that step is an API/OpenAPI operation;
- criteria paths parse, `status` is allowed only for HTTP steps and `matchesOutputSchema` only when the base tool
  has an output schema;
- output mapping references resolve to earlier steps or composite input, with the same HTTP-only status rule;
- `timeoutMs` is within bounds.

For an MCP source, local names resolve against the source's allowed tool list and the snapshotted/discovered tool
definitions available to the builder; a published version always resolves against its snapshots, so drift is
still refused until the source is synced and a new version is published.

### Compilation and runtime wiring

`packages/tools/src/composite.ts` owns sequencing, mapping and criteria evaluation and exports `tools`/`create`
like the other tool modules. It imports only `@xone/agent` and `@xone/contracts`. It receives a step invoker from
`@xone/builder`:

- API/OpenAPI steps call `HttpOperation.call` with the same source options already used for ordinary operations
  (auth resolution, credentials, egress approvals, known secrets, limits, signal, per-step idempotency key). This
  preserves status, response projection, redaction and error classification.
- Native and MCP steps call the compiled base `Tool.Info` with arguments parsed by that tool's input schema and the
  call context. Their result is the redacted output string; status is unavailable.

The compiled composite is an ordinary `Tool.Info` with a `Toolbox.ToolPin`, using the model-facing definition hash
`Tool.hash(tool)` as other toolbox tools do. Its description adds the untrusted-data sentence when the derived
trust is `untrusted`. Its `resources` include the static resources of its steps (at least every API step's base
host) so host/file permission patterns still see them. `Snapshots` and version records need no schema change: the
composite definition and compiled snapshot live in the existing toolbox spec and snapshot tables. No migration
step is added.

### Derived metadata

- `risk` is the highest step risk: `read < write < destructive`. A composite can never appear safer than any step.
- `effect` is `read` when every step is `read`; `idempotent` when every step is `read` or `idempotent` and at least
  one is `idempotent`; otherwise `unsafe`.
- `trust` is `trusted` only when every step is `trusted`; any untrusted step makes the composite untrusted so its
  output taints the run and reaches the model in the untrusted-data envelope.

### Versioning

The existing semver diff gains composite rules:

| Change | Bump |
| --- | --- |
| New composite | minor |
| Composite removed or renamed | major |
| Composite `description`, `title`, `examples`, `category`, `deprecated` | patch |
| Composite parameter schema narrowed, required added, output schema removed/narrowed | major |
| New optional parameter or new output field | minor |
| Steps, operations, mappings, criteria or timeout lowered | major |
| Timeout raised | patch |
| A referenced base operation changed | at least that operation's bump |

Because risk is derived, raising a base operation's risk also raises the composite's risk and produces the major
risk bump the existing diff already applies.

### Lint, checks and manifests

- Lint reuses description, name-length and parameter-schema rules for composites; a warning flags a one-step
  composite (expose the operation directly) and an oversized composite. Errors block, warnings do not.
- Validation, lint and publish checks run through the existing change-request check flow. Saved composite test
  cases with per-step fixtures are a follow-up; the first implementation proves behavior with contract, builder
  and runtime tests against a real local HTTP server.
- `ToolboxManifest.Info` gains optional `composites` (default `[]`). Export includes it when non-empty and import
  round-trips it through the same validation. Older builds reject a manifest containing composites because their
  strict objects do not know the key, which fails safely instead of dropping steps.
- No new API route is needed: existing toolbox create/update/validate/test/check/publish/export routes carry the
  spec. `Catalog.Tool` gains an optional read-only step summary `{ id, operation, risk }[]` so Studio and policy
  authors can see what a composite runs.

## Runtime

One composite call runs in `@xone/tools/composite`:

1. The engine parses the model's arguments with the composite's strict schema and applies permission to the
   composite tool name before any step runs. There is one permission decision and at most one approval for the
   whole composite. `noRemember` still applies to destructive composites, and write/destructive composites default
   to `ask`.
2. Steps run in order with a shared deadline and the call's abort signal. Each step's mapped input is resolved from
   the already-validated composite input and earlier redacted outputs. A missing path or failed mapping stops
   before invoking that step.
3. The step invoker runs the base tool with a stable per-step idempotency key derived from the call's idempotency
   key and step id. Step errors and non-2xx responses stop the composite.
4. Criteria run on the step's status and redacted output. A failure stops the composite with a redacted
   `Tool.Error` naming the step and criterion.
5. After all steps pass, the output mapping and schema validation produce the result. The runtime redacts the final
   text with the known secrets before returning it.

The engine, run events and Chat's run-state fold do not change. One `tool.called` event records the composite name,
toolbox pin, risk, approval result and outcome; inner steps are implementation details of the reviewed composite
definition, not model tool calls. The pin still carries the toolbox version and definition hash for audit and
recovery.

### Policy boundary

Permission rules match the composite tool name, not its inner operations. That is intentional: the composite is a
separately named, reviewed, published tool whose risk and trust cannot be lower than its steps. A policy that must
deny an operation denies or omits the composite; an operator reviewing a publish sees the step list and the
derived risk. This avoids re-prompting mid-sequence, which would defeat the intent-level tool, while preventing a
composite from hiding a destructive step behind a read tool name. If a future requirement needs inner-step policy
checks, it must add an engine-level preflight rather than a runtime-only check.

### Secrets, egress and untrusted data

Composite steps use the same compiled base tools and options as ordinary calls, so credentials resolve only at the
sending edge, each HTTP step keeps its source's egress checks, auth binding, limits and response projection, and
every step output is already redacted before mapping. Composite errors contain step ids, operations, paths and
criterion messages, never raw inputs or secret values. Any untrusted step marks the composite untrusted, so its
output reaches the model as untrusted data.

## Alternatives considered

- **Custom code or a sandbox.** Rejected by the phase 5 decision; composites cover fixed API/tool sequences with
  data only.
- **Let the model call the operations itself.** Already possible, but it spends steps, repeats identifiers and
  relies on prompt discipline for success checks. Composites are for stable, repeated sequences; tools with
  open-ended judgement stay raw operations plus skills/subagents.
- **Full Arazzo engine.** The standard's branching, reusable workflows, cross-document references and expression
  language are much larger than the named use case needs. This design borrows the ordered-step, success-criteria
  and input/output shape while keeping a small closed schema and no expression evaluation beyond path lookup.
- **Cross-toolbox or LLM steps inside a composite.** Would introduce a second orchestration layer beside agents and
  subagents and complicate pins, permissions and audit. A composite stays inside one toolbox version; multi-toolbox
  work stays with the agent.
- **A new orchestration service or MCP gateway.** Adds a runtime service for behavior that compiles into the
  existing `Tool.Info` port.

## Testing

The first implementation uses the repository's real ports and a real local HTTP server, not mocks:

- contract tests for `Composite`, `Value`, assertions and manifest round-trip;
- validation tests for unknown operations, name collisions, forward references, missing/extra mappings, bad paths,
  non-HTTP status criteria, schema bounds and composite-to-composite references;
- runtime tests for sequencing, input/output mapping, JSON/non-JSON outputs, exact and class criteria, failure
  messages without secrets, untrusted trust propagation, timeout and abort, and output schema validation;
- builder tests for derived risk/effect/trust, pin and snapshot compilation, semver bumps and manifest export/import;
- one real HTTP flow proving a two-step composite on a local `Bun.serve` server: the first response feeds the
  second request, a criterion rejects a bad response, and the mapped output is returned.

The narrowest proving test before the runtime exists is a two-step composite against that local server: without the
implementation the composite cannot compile or execute; with it the second request carries a value from the first
response and the composite returns only the mapped output.

## Later, not in the first version

- Branching, loops, retries beyond source limits, parallel steps and compensation.
- Composite steps that call other composites or tools in another toolbox.
- Saved composite test cases with per-step fixtures and a Studio step-trace test view.
- Inner-step permission preflight if operators need to deny an operation inside an allowed composite.
- Studio composite editor UI; the first version accepts composites through the existing spec/API and manifest.
