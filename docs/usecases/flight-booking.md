# Use case: employee flight booking agent

Status: design, nothing built.

## Goal

An employee asks for a business trip in plain words ("Hanoi to Singapore, Monday 9am meeting, back Wednesday
evening"). An agent finds flights that meet the company travel policy, gets the needed approvals, books, and
handles changes, cancellations and disruptions afterwards. The traveler never types passport details twice and
never files the ticket as an expense by hand.

## Actors

| Actor | Wants |
|---|---|
| **Traveler** (employee) | A good flight with little effort, quick rebooking when plans change. |
| **Approver** (line manager, budget owner) | To approve only exceptions, with the reason and the price difference in front of them. |
| **Booker** (executive assistant, HR, team lead) | To book for someone else, or for a group. |
| **Travel manager / finance** | Policy compliance, spend per cost center, reuse of unused tickets. |
| **Security / HR** (duty of care) | To know who is where during an incident. |

## Sample travel policy

The policy is the core of the product: without it this is a flight search engine.

- Economy for flights under 6 hours, premium economy above 6 hours. Business class needs VP approval.
- Pick the lowest logical fare within ±2 hours of the requested time; a more expensive fare needs a reason.
- Book at least 14 days ahead; later bookings need manager approval.
- Prefer the company's partner airlines when the fare is within 10% of the lowest.
- At most 2 employees from the same department on one flight.
- Fare cap per route band (e.g. domestic 3,000,000 VND, regional 400 USD, long haul 1,200 USD one way).
- Use credits from unused tickets before paying for a new fare.

## Use cases

Priority: **P0** is the MVP, **P1** follows, **P2** later.

### UC-1 Book a trip from a plain request (P0)

**Trigger:** the traveler writes a request in chat.

1. The agent reads the request and the traveler profile (home airport, preferences).
2. It turns the request into time windows. A 9am Monday meeting means arriving Sunday evening or on a first flight
   that lands before 7am.
3. It asks one question if something essential is missing (return date, city with several airports).
4. It searches fares and checks each against the policy.
5. It shows 2–3 in-policy options: price, times, stops, airline, and why each is listed.
6. The traveler picks one. The agent asks to confirm before booking (permission `ask`).
7. It books, returns the PNR and e-ticket, and adds the flight to the calendar.

**Done when:** the ticket is issued, charged to the traveler's cost center, and in their calendar.

**Edge cases:** no in-policy fare exists (go to UC-2); fare changes between search and booking (search again, show the
new price); passport missing from the profile (ask, store it in the profile).

### UC-2 Out-of-policy approval (P0)

**Trigger:** the chosen option breaks a policy rule, or no in-policy option exists.

1. The agent names the rule that fails and the cheapest in-policy alternative.
2. It asks the traveler for a reason ("client meeting moved, only this flight arrives in time").
3. It sends the approver one request: itinerary, price, the in-policy alternative, the difference, the reason.
4. The approver approves or rejects. The run waits.
5. Approved: book as in UC-1. Rejected: offer the in-policy alternative.

**Done when:** booked with the approval on record, or the traveler has the alternative.

**Edge cases:** approver does not answer within N hours (remind, then escalate to the approver's manager); fare expires
while waiting (hold the fare when the airline allows it, otherwise search again and send a new request if the price
changed).

### UC-3 Change or cancel a booking (P0)

**Trigger:** "My meeting moved to Tuesday, shift my flight" or "Cancel my Singapore trip".

1. The agent finds the booking by traveler and trip.
2. For a change, it compares the change fee plus fare difference with cancelling and buying a new fare.
3. It shows the cost of each choice and asks to confirm.
4. It changes or cancels. A cancelled ticket's value is stored as credit for the traveler.
5. It updates the calendar.

**Done when:** the new itinerary is ticketed, or the booking is cancelled and the credit recorded.

### UC-4 Traveler profile and preferences (P0)

1. The agent keeps per-traveler details: legal name as on the passport, passport number and expiry, frequent-flyer
   numbers, seat and meal preferences, home airport, cost center, approver.
2. Every booking fills these in. The agent asks only for what is missing and stores the answer.
3. The traveler can view and change their profile by asking.

**Rule:** passport and identity data are visible only to the traveler, their bookers and the booking tool, never in
logs or other travelers' runs.

### UC-5 Disruption handling (P1)

**Trigger:** the airline delays or cancels a booked flight (an external event, not a chat message).

1. The agent tells the traveler what changed.
2. It searches rebooking options on the same airline first (usually free), then others.
3. It asks the traveler to pick, rebooks, and tells the hotel and the meeting organizer when the arrival moves.

**Needs:** runs started by an event (webhook), which the engine does not have yet.

### UC-6 Booking for someone else (P1)

1. A booker names the traveler ("book for Lan in Sales").
2. The agent checks the booker may book for that person, then follows UC-1 with the traveler's profile and policy.
3. Confirmation goes to both; approval goes to the traveler's approver, not the booker's.

### UC-7 Group / team travel (P1)

1. "Book the Da Nang offsite for these 8 people, arrive by Thursday noon."
2. The agent groups travelers by origin city, finds flights that arrive close together, and applies the
   same-flight limit per department.
3. One approval covers the whole group with a total cost.
4. It books each traveler and sends one summary to the organizer.

### UC-8 Visa and document check (P1)

Before booking an international trip, the agent checks the traveler's nationality against the destination's entry
rules and flags: visa needed, transit visa needed for the connection, passport expiring within 6 months of return.

### UC-9 Expense handoff (P1)

After ticketing, the agent sends the invoice and e-ticket to the expense system with the cost center and trip
purpose, so no one files it by hand.

### UC-10 Unused ticket credits (P2)

Before paying for a new fare, the agent checks the traveler's credits on that airline and uses them when valid.
Finance can ask for credits about to expire.

### UC-11 Duty of care (P2)

Security or HR asks "Who is in Bangkok today?" and gets travelers with flights or stays there, with contact details.
Read-only, and only for those roles.

### UC-12 Budget and carbon report (P2)

Spend per cost center against budget, policy compliance rate, average days booked ahead, CO₂ per trip. The agent
warns a traveler when their department's travel budget is nearly spent, and shows train options when the trip is
under 4 hours by rail.

## MVP

UC-1, UC-2, UC-3, UC-4. Prove it with the scripted model and a fake flight provider before connecting a real one.

## Building it with the agent builder

Scope: everything this agent needs must be set through the builder API, with no code and no restart. Five things
are configured: **agents**, **subagents**, **permission policy**, **MCP servers** and **skills**. Traveler identity,
manager approval routing and event triggers are out of scope here.

Two meanings of "policy" in this doc: the **travel policy** is company rules the agent follows (a skill); the
**permission policy** is the engine's allow / ask / deny rules on tool calls.

### Status today

| Configurable | Today | API today | Missing |
|---|---|---|---|
| Agent | `AgentSpec` stored by `@xone/builder`, compiled on save | `GET/POST /api/agents`, `GET/PUT/DELETE /api/agents/:id` | — |
| Subagent | `subagents: [agentID]`, `mode: "subagent"`, `task` tool, depth 2, child rules capped by the parent | Same as agent | — |
| Permission, per agent | `permission` ruleset in the spec, capped by the ceiling | Same as agent | — |
| Permission, ceiling | Platform settings `permission`, with an optional registry `policy` chosen through `/api/settings/ceiling` | `GET/PUT /api/settings/ceiling` | - |
| Saved approvals | Store | `GET /api/permissions/rules`, `DELETE …/:ruleID` | `noRemember` on registry policies |
| MCP servers | Registry `mcp` items connected on save, with operator review of changed definitions | `GET/POST /api/registry`, `GET /api/registry/:id/reviews` | - |
| Skills | None (removed) | None | Registry `skill` items, `skills` in `AgentSpec` |

Agents and subagents are done. Policy, MCP and skills are the work.

### A registry of reusable parts

Nothing an agent uses is defined inside the agent. Policies, skills, MCP servers and prompt blocks are **registry
items**, each created once and referenced by ID from any number of agents. A future `hotel-booker` reuses the
`travel-policy` skill and the approval policy that `travel-booker` uses, instead of copying them.

**Item kinds**

| Kind | ID prefix | Spec | Used by an agent as |
|---|---|---|---|
| `policy` | `pol_` | `{ rules: Permission.Ruleset, noRemember: string[] }` | `policies: [pol_…]` |
| `skill` | `skl_` | `{ body }` (markdown) | `skills: [skl_…]`, loaded with the `skill` tool |
| `mcp` | `mcp_` | `{ prefix, command, args, env } \| { prefix, url, headers }` | `tools: [{ mcp: "mcp_…", tools? }]` |
| `prompt` | `prm_` | `{ body }` (markdown) | `prompts: [prm_…]`, put before the agent's own prompt in order |

Agents stay where they are (`/api/agents`) and are already reusable as subagents by ID.

**Fields on every item**: `id`, `kind`, `name` (unique per kind), `category`, `description`, `spec`, `createdAt`,
`updatedAt`.

**Category** is a slug that groups items for reuse and for the builder's pickers: `common` for company-wide building
blocks any agent may take, and one per domain (`travel`, `finance`, `hr`). Agents get a `category` too. It groups items
and does not restrict use: any agent may reference any item.

**Rules**

- **Reference by ID.** Renaming an item breaks nothing. The one exception is an MCP server's `prefix`: tool names are
  `<prefix>_<tool>`, and policies key on tool names, so `prefix` is fixed at creation.
- **Edits are live.** Saving an item recompiles every agent, as `refresh()` does after agent saves today. An agent
  that no longer compiles shows its errors in `GET /api/agents/:id`; runs already going keep what they started with.
- **Delete is refused while used**, with the names of the agents using it, the same as subagents today.
- **Secrets never enter the registry.** `env` and `headers` values hold `${env:NAME}`, filled from the environment
  when connecting.

**How policies combine**

```text
own      = merge(policy₁, policy₂, …, policyₙ, agent.permission)   later keys replace earlier ones
rules    = strictest(ceiling, own)                                  the ceiling can only tighten
noRemember = union of every policy's noRemember, ceiling included
```

The **ceiling** is one `policy` item chosen in settings, so it is edited like any other policy. Until one is
chosen (`policyID: null`), platform settings `permission` is the ceiling. A tool in `noRemember` never turns an `always` reply into a saved rule,
so one "remember" cannot approve every later booking.

**`AgentSpec` changes**

```ts
category: string            // default "common"
prompts: string[]           // prm_ IDs
policies: string[]          // pol_ IDs, applied in order before `permission`
skills: string[]            // skl_ IDs
tools: (ToolboxRef | { mcp: string; tools?: string[] })[]  // a published toolbox version, or an MCP server from the registry
permission: Ruleset         // the agent's own rules, last
```

`compile` resolves every ID through the registry and reports a missing or wrong-kind ID per field, for example
`["policies", 1]: "pol_x is not a policy"`.

**API** (contracts first: a new `packages/contracts/src/registry.ts` with `Registry.Item` as a union on `kind`, routes
in `api.ts`)

| Route | Effect |
|---|---|
| `GET /api/registry?kind=&category=` | List items without their spec bodies |
| `POST /api/registry` | Create; the body's `kind` picks the spec schema |
| `GET /api/registry/:id` | One item with its spec |
| `PUT /api/registry/:id` | Replace name, category, description, spec. `kind` and an MCP `prefix` cannot change |
| `DELETE /api/registry/:id` | Refused while used |
| `GET /api/registry/:id/usage` | Agents that reference it, directly or as the ceiling |
| `POST /api/registry/:id/test` | `mcp` only: connect and list tools without saving |
| `GET /api/registry/categories` | Categories with item counts per kind |
| `GET/PUT /api/settings/ceiling` | `{ policyID }`: which policy is the ceiling |

The fixed MCP server wiring in `apps/server/src/main.ts` goes away: MCP servers are connected by the builder when
created or edited, and dropped when deleted.

**Storage**: one table owned by `@xone/builder`, next to the agents, with a memory adapter and the Postgres adapter
running one contract suite:

```text
registry_items(id PK, kind, name, category, description, spec JSONB, created_at, updated_at, UNIQUE(kind, name))
settings(key PK, value JSONB)        -- ceiling_policy_id
```

### The flight-booking agent, built from the registry

Registry items, created once:

| Item | Kind | Category | Spec |
|---|---|---|---|
| `baseline` | policy | common | `{ "*": "ask", "get_current_time": "allow", "read_notes": "allow" }` (the ceiling) |
| `company-voice` | prompt | common | Tone, language, how to address employees |
| `travel-policy` | skill | travel | The sample travel policy above |
| `flights` | mcp | travel | `prefix: "flights"`, `url`, `headers: { "Authorization": "Bearer ${env:FLIGHTS_TOKEN}" }` |
| `flight-approvals` | policy | travel | search and get `allow`; book, change, cancel `ask`; `noRemember` on all three |

```text
1. POST /api/registry  × 5               the items above
2. PUT  /api/settings/ceiling            { "policyID": "<baseline id>" }
3. POST /api/agents    policy-checker    (subagent)
4. POST /api/agents    travel-booker     (primary, subagents: [policy-checker id])
5. POST /api/sessions { agentID }  then  POST /api/runs { task, sessionID }
```

`policy-checker`:

```json
{
  "name": "policy-checker",
  "category": "travel",
  "description": "Checks a flight option against the travel policy and lists every rule it breaks",
  "prompt": "Load the travel-policy skill. For the itinerary given, answer PASS or FAIL with each broken rule and the cheapest compliant alternative if one was given.",
  "skills": ["<travel-policy id>"],
  "mode": "subagent"
}
```

`travel-booker`:

```json
{
  "name": "travel-booker",
  "category": "travel",
  "description": "Books, changes and cancels employee flights within the travel policy",
  "prompts": ["<company-voice id>"],
  "prompt": "You book business flights for employees. Load the travel-policy skill first. Check every option with policy-checker before offering it. Never book without the traveler's confirmation.",
  "tools": [{ "toolbox": "<time-and-notes toolbox id>", "version": 1 }, { "mcp": "<flights id>" }],
  "skills": ["<travel-policy id>"],
  "policies": ["<flight-approvals id>"],
  "subagents": ["<policy-checker id>"],
  "limits": { "maxSteps": 30 },
  "mode": "primary"
}
```

**Reuse by a later agent.** A `hotel-booker` adds one `hotels` MCP item and one `hotel-approvals` policy, and
references `company-voice`, `travel-policy`, `baseline` (through the ceiling) and `policy-checker` as they are.
Editing `travel-policy` once changes what both agents follow; `GET /api/registry/<travel-policy id>/usage` shows both
before the edit.


### Limits accepted for now

- The travel policy is followed by the model, not enforced. A strict cap belongs in the flight MCP server, which can
  refuse an out-of-policy `book_flight`.
- Approval comes from whoever watches the run, within `permissionTimeoutSeconds`. No manager routing.
- `notes` is one file for every traveler, so profiles are a demo only. Do not store real passport data.
- For tests, a fake `flights` MCP server with fixed fares, connected by `command`, stands in for a real provider.

## Open questions

- Which flight provider or travel management company does the company use today?
- Is the approver always the line manager, or does it depend on amount?
- Who pays: company card on file per traveler, or a central lodge card?
- Do hotels and ground transport belong in scope, or flights only?
