# Agent marketplace

Status: **paused** on 2026-12-31. Do not build from this proposal. It was approved on 2026-12-25, with every
recommendation under "Decisions" accepted, and tracked as `agent_playground-13u`. Written against
`feat/yellow-duck-brand` at `9e95977` plus its uncommitted changes, from source; findings marked "ran" were also
reproduced against the real builder with memory stores.

[ADR 004](../redesign/06-adrs/004-one-record-across-graduation.md) replaces sharing by copy: sharing an agent keeps the
same record. See conflict C1 in [open questions](../redesign/07-open-questions.md).

| Part                                                                        | Now                                                                          |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Finding 1, draft runs and toolbox access                                    | Fixed                                                                        |
| Listings, submissions, review, snapshots, installs, update notices          | Not built. Sharing an agent follows ADR 004                                  |
| Snapshot format, secret checks, hiding what a viewer cannot read, readiness | May be reused, smaller, for internal department templates (roadmap step 6.8) |

`packages/builder/src/marketplace.ts` and the `/api/marketplace` routes are the connector catalog, not this proposal.

## Summary

A maintainer submits one published version of an agent. An admin approves it. Every signed-in user of the install can
then find it, read its definition and install an editable draft of their own.

The marketplace shares definitions. It does not change who may run agents: any signed-in user can already run any
published agent.

**One existing gap must be closed first.** A draft can run with a private toolbox its user cannot read (finding 1).
Without that fix, installing a copy would hand people other teams' credentials. It is slice 0 below.

## Where the code differs from the brief

| #   | Finding                                                                                                                                                                                                                                                                                                 | Effect on this design                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Draft runs do not check toolbox access** (ran). `resolveNode` checks it only when publishing. A contributor who maintains a draft can name a private toolbox by ID and run it; the call went out with the admin's credential. Shared connections are picked without looking at the user either        | "Existing checks still apply" is not true for drafts today. Fix before install ships                                                                                                                            |
| 2   | **Private tool names are already visible** (ran for the catalog). `GET /api/catalog/tools` takes no actor and lists the tools and names of private toolboxes. `GET /api/agents` lists each agent's tool names. Draft compile errors name the toolbox (`Toolbox 'secretbox' has no published version 1`) | The marketplace can hide names in its own responses, but not in these. The compile error must be fixed, since an installed draft shows it. The other two are decision 3                                         |
| 3   | **Creating an agent is admin only** (`agent.create`, `agent.import` are `admin-recent`)                                                                                                                                                                                                                 | Install lets every contributor own an agent, publish it and occupy a unique name. They could empty the copy and use it as a blank agent. The brief implies this, but it is a real change in rights (decision 1) |
| 4   | **A draft that does not compile cannot be saved.** `saveAgent` and `saveDraftAgent` both refuse it, and builder's rules say so                                                                                                                                                                          | Install needs its own create path that stores the draft with its errors. Loading already copes with such agents. The first edit in Studio must then fix or remove every broken reference at once                |
| 5   | **Not everything can be pinned.** Guardrails are bare IDs, knowledge bases are live data, and providers and model profiles have no versions                                                                                                                                                             | Pin what the spec can express. For the rest, show the difference from the snapshot                                                                                                                              |
| 6   | **Admins may approve their own work.** Agent change requests refuse self-approval only for non-admins; toolbox approval has no such check                                                                                                                                                               | Following existing rules, an admin can submit and approve alone (decision 5)                                                                                                                                    |
| 7   | Existing rejections make the reason optional                                                                                                                                                                                                                                                            | The marketplace uses its own input, with a required reason                                                                                                                                                      |

## Data model

A new store, `packages/builder/src/marketplace-store.ts` with `marketplace-store/postgres.ts`, migration scope
`marketplace`. It reads the database on each call and keeps no in-process copy, so several servers agree.

| Table                    | Holds                                                                                                                                                     | Constraints                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `marketplace_listing`    | `id`, `agent_id`, `publisher_id`, `unlisted_at`, `unlisted_by`, `revision`, `created_at`                                                                  | One per source agent. No foreign key to `agent`, so it outlives the source               |
| `marketplace_submission` | `id`, `listing_id`, `state`, `version`, `agent_version`, listing text, `snapshot`, `snapshot_hash`, submitter, reviewer, `reason`, `revision`, timestamps | At most one `pending` per listing (partial unique index). `(listing_id, version)` unique |
| `marketplace_install`    | `user_id`, `request_id`, `input_hash`, `agent_id`, `submission_id`, `state`, `created_at`                                                                 | Primary key `(user_id, request_id)`. `agent_id` unique                                   |

- New ID kinds: `listing` → `lst`, `listingSubmission` → `lsb`.
- `version` is the listing's own number (1, 2, 3). It is assigned on approval, so rejections leave no gaps.
- The publisher is whoever first submitted the listing. Each version also records its own submitter.
- `snapshot` is `JSON`, not `JSONB`: the order of permission patterns decides which rule wins, and `JSONB` loses it.
- The agent spec is unchanged. A copy's origin lives in `marketplace_install`, so content hashes do not move.

### Listing text

| Field         | Limit                       | Rendering  |
| ------------- | --------------------------- | ---------- |
| Title         | 100                         | Plain text |
| Summary       | 200                         | Plain text |
| Description   | 10,000                      | Markdown   |
| Release notes | 2,000                       | Markdown   |
| Category      | `Registry.Category`         | Plain text |
| Tags          | 10, each a slug of up to 40 | Plain text |

Markdown uses the `react-markdown` already in Studio, with no raw HTML and no images. Links are `https` only and open
with `rel="noopener noreferrer nofollow"`. Prompts are shown as plain text, never rendered.

## Snapshot format

```ts
{
  format: 1,
  spec: AgentSpec.Info,         // the stored version's spec, as written
  release: { digest, manifest },// the stored release record
  toolboxes: { id, build, semver }[],
  prompts: { id, version, name, body }[],
}
```

- `snapshot_hash` is the SHA-256 of the canonical snapshot plus the ordered permission rules, as `Release.digest` does.
- Prompt block text is copied in. Otherwise "the full prompt" would vanish once its source agent, and then the block,
  is deleted. This goes slightly beyond "spec and release record".
- Skills, policies and guardrails are stored by name, version and hash. Any signed-in user can already read them.
- Versions published before release manifests existed cannot be submitted. The message says to publish again.
- Memory **settings** are part of the spec and are copied. Memory contents, runs, sessions, triggers, keys, channels,
  connections, secrets and knowledge documents are never read.

**The stored snapshot never leaves the server.** Its manifest names private resources, including those of subagents.
Every response goes through one function, `Marketplace.view(snapshot, viewer)`.

### What a viewer cannot read

Follow `AgentPreview`: say that something is hidden, by kind, without names or counts.

- Leave out tools and knowledge bases the viewer cannot read.
- Leave out permission rules, transforms and completion rules that name only hidden tools.
- Subagents show their name and version. Their prompts and tools are not shown.
- Prompt text is not altered. It may mention a private resource, so the submit screen tells the publisher.

### Secrets

At submit, the spec, prompt blocks and listing text are checked with `Redact.contains` against every known secret:
environment, provider, guardrail and webhook values, every user's stored secrets, and connection tokens. The existing
`redactionValues()` covers only the first four. The error names the field, never the value or its owner. The check runs
again at approval, and responses are redacted on read in case a secret is added later.

## States

```
             approve
  pending ──────────▶ approved
     │ ├── reject ──▶ rejected
     │ └─ withdraw ─▶ withdrawn
```

- All three end states are final. A corrected submission is a new one.
- The latest approved version is what people see. A pending or rejected newer one changes nothing.
- Listed or unlisted is a property of the listing, not a review state. Unlisting also withdraws a pending submission.
- There is no "relist" button. Approving a new submission lists it again, so returning always passes review.
- Decisions update `WHERE state = 'pending' AND revision = $expected` with the listing row locked. The loser of a race
  gets `409` with the current state.

## Routes and policies

| Route                                                   | Key                       | Policy             | Who                                                 |
| ------------------------------------------------------- | ------------------------- | ------------------ | --------------------------------------------------- |
| `GET /api/marketplace`                                  | `marketplace.list`        | `authenticated`    | Everyone. `q`, `category`, `tag`, `limit`, `offset` |
| `GET /api/marketplace/filters`                          | `marketplace.filters`     | `authenticated`    | Categories and tags in use                          |
| `GET /api/marketplace/listings/:listingID`              | `marketplace.get`         | `authenticated`    | Everyone when listed                                |
| `GET …/listings/:listingID/versions/:version`           | `marketplace.version`     | `authenticated`    | Same                                                |
| `GET …/listings/:listingID/versions/:from/diff/:to`     | `marketplace.diff`        | `authenticated`    | Same                                                |
| `GET …/listings/:listingID/versions/:version/readiness` | `marketplace.readiness`   | `authenticated`    | The caller's own readiness                          |
| `POST …/listings/:listingID/versions/:version/install`  | `marketplace.install`     | `authenticated`    | Everyone when listed                                |
| `POST …/listings/:listingID/unlist`                     | `marketplace.unlist`      | `authenticated`    | Publisher or admin                                  |
| `GET /api/marketplace/preview?agentID=&version=`        | `marketplace.preview`     | `authenticated`    | Agent maintainer or admin                           |
| `GET /api/marketplace/submissions`                      | `marketplace.submissions` | `authenticated`    | Admin: all. Others: their own                       |
| `GET /api/marketplace/submissions/:submissionID`        | `marketplace.submission`  | `authenticated`    | Submitter or admin                                  |
| `POST /api/marketplace/submissions`                     | `marketplace.submit`      | **`recent`**       | Agent maintainer or admin                           |
| `POST …/submissions/:submissionID/approve`              | `marketplace.approve`     | **`admin-recent`** | Admin                                               |
| `POST …/submissions/:submissionID/reject`               | `marketplace.reject`      | `admin`            | Admin                                               |
| `POST …/submissions/:submissionID/withdraw`             | `marketplace.withdraw`    | `authenticated`    | Submitter or admin                                  |
| `GET /api/agents/:agentID/origin`                       | `marketplace.origin`      | `authenticated`    | Agent maintainer or admin                           |

**Recent sign-in** is for the two steps that disclose something: submit and approve. What others have read cannot be
taken back. Approve and reject match the toolbox routes. Withdraw and unlist only reduce exposure, so they stay easy.
Install discloses nothing new.

Pending, rejected and unlisted items answer `404` to people who may not see them, not `403`, so nobody can probe for
them. Chat calls none of these routes, so `apps/chat/lib/api-access.ts` does not change.

## Permissions

| Action                                 | Contributor | Agent maintainer | Publisher               | Admin |
| -------------------------------------- | ----------- | ---------------- | ----------------------- | ----- |
| Browse, read, install a listed version | Yes         | Yes              | Yes                     | Yes   |
| Submit a version                       | No          | Yes              | Only while a maintainer | Yes   |
| Read or withdraw a pending submission  | No          | Own only         | Own only                | Yes   |
| Approve or reject                      | No          | No               | No                      | Yes   |
| Unlist                                 | No          | No               | Yes                     | Yes   |
| Read an unlisted listing               | No          | No               | Yes                     | Yes   |

These rules go in `access.ts`. If the source agent is deleted, nobody can submit a new version, but the publisher and
admins can still unlist.

## Install

**Request:** `{ requestID, name }`, with `requestID` a UUID made once per install dialog.

1. Refuse if unlisted, or if the version is not approved.
2. Check the name. If taken, return a field error on `name`.
3. Insert the claim `(user, requestID)` with an agent ID chosen now.
4. Create the draft with that ID, make the installer its only maintainer, then mark the claim done.
5. Audit, and return the agent.

**Retry.** The same request returns the same agent. A crash after step 3 or 4 resumes with the same agent ID, so there
is never a second one. The same `requestID` with different input is `409`. If the copy was deleted since, the retry says so
and does not recreate it. If another server takes the name between steps 2 and 4, the claim is released and the user is
asked for another name. The PostgreSQL unique-name error, which today surfaces as `500`, is mapped to that field error.

**Pinning**

| Reference                                    | In the copy                                            |
| -------------------------------------------- | ------------------------------------------------------ |
| Prompts (routing included), skills, policies | Exact version from the manifest                        |
| Subagents                                    | Exact version from the manifest                        |
| Toolboxes                                    | Exact semver of the pinned build                       |
| Provider and model                           | Same provider; the resolved model written out          |
| Guardrails, knowledge bases, model profiles  | Same ID, current content. Readiness says if it changed |

**Private toolboxes.** The copy keeps the toolbox ID and version but gets `tools: []`, which offers the model nothing.
Rules that named its tools are left out. Publishing still fails with "Unknown toolbox", as required, and no operation
name leaks. If access is granted later, the owner picks the tools again.

### Readiness

Readiness reuses the requirement checks behind `AgentPreview`. It calls no model or outside service.

| Item                      | Ready                                  | Needs setup                                                   | Unavailable                          |
| ------------------------- | -------------------------------------- | ------------------------------------------------------------- | ------------------------------------ |
| Toolbox                   | Readable and version published         | Toolbox disabled                                              | Cannot read, or deleted: same answer |
| Connection or secret name | Usable                                 | Missing, expired or outdated, and who can fix it              | Its toolbox is unavailable           |
| Model provider            | Exists with a key                      | Key missing, or no default model                              | Deleted                              |
| Knowledge base            | A run of this user may search it       |                                                               | Cannot read, or deleted: same answer |
| Subagent                  | Version exists and may be delegated to |                                                               | Deleted                              |
| Registry part             | Version exists                         | Same policy pinned at another version than the platform limit | Deleted                              |

Yanked and deprecated versions still work when pinned exactly, so they are ready with a warning. Results are advisory;
publish decides.

## Updates

`GET /api/agents/:agentID/origin` returns the listing, the installed version, the newest approved version and whether it
is still listed. The agent page shows a notice when a newer one exists.

The diff compares the **installed snapshot with the newest one**, using `Revision.diffAgent` on both filtered views. It
does not include the user's own edits, and the screen says so. "Get new version" opens the install dialog and makes a
separate copy. When unlisted, the page says "No longer listed" and offers nothing.

## Audit

Six new `Audit.ConfigType` values, all through `appendConfig`: `config.listing.submitted`, `.approved`, `.rejected`,
`.withdrawn`, `.unlisted` and `.installed`. Each holds actor, target ID, version and snapshot hash. No titles, prompts
or rejection reasons. An install also records the existing `config.agent.created` for the new agent. No migration is
needed: the `type` column is free text. As today, the record is written after the change, not in the same transaction.

## Studio

| Screen                                | Pattern   | Content                                                                                                                  |
| ------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `/marketplace`                        | P1 browse | Search, category and tag in the URL; paginated table. New item in the Build group                                        |
| `/marketplace/[id]`                   | P2 detail | Description, publisher, prompt, tools with risk, permissions, requirements, version history. One primary action: Install |
| Install dialog                        | Modal     | Readiness, then name. Opens the new draft                                                                                |
| `/marketplace/submit?agent=&version=` | P3        | Listing text, then the exact public view with the full prompt and a confirmation box                                     |
| `/marketplace/submissions/[id]`       | P2        | Submission with its public view and a diff from the last approved version. Decisions are made here                       |
| `/reviews`                            | P1 queue  | Adds an Agents tab beside Toolboxes; rows open the submission                                                            |
| `/agents/[id]`                        | existing  | "Submit to marketplace" on a published version; origin and update notice                                                 |

The submit form sends back the `snapshotHash` it displayed. If the snapshot changed since, the server refuses and asks
for confirmation again. Every screen covers loading, empty, error and forbidden states, plus keyboard use and focus
return. Copy goes in `en.json` and `vi.json`.

## Risks

| Risk                                                                                                                                                                 | Handling                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A copied prompt carries hidden instructions                                                                                                                          | Admin review, the full prompt shown, no automatic run or publish. Not eliminated                                |
| Copies block deletion. Skills, toolboxes and subagents cannot be deleted while an agent references them, so strangers' copies can now hold a team's resource         | Existing "Used by" message lists the copies; an admin can remove them                                           |
| A subagent uses a private toolbox. A published copy may delegate to it                                                                                               | Unchanged: the same user can already run that subagent directly                                                 |
| Secret check acts as an oracle for guessing values                                                                                                                   | Generic message, submission is audited. Very short secrets may cause false refusals                             |
| Large snapshots                                                                                                                                                      | Spec limits already apply; the server's 1 MiB body limit covers the listing text                                |
| Conflicts with work in progress: `api.ts`, `client.ts`, `policy.ts` and `builder.ts` have uncommitted changes, and a secrets audit is open as `agent_playground-bfe` | New logic goes in its own files; shared files get small additions. Slice 0 should be checked against that audit |

## Slices

| #   | Slice                                                      | State                                                               | Done when                                                                                                                       |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Draft toolbox access, masked errors and a filtered catalog | Access checks and masked errors built. Filtered catalog: see AGE-91 | Finding 1 has a failing test that now passes, for new, continued and unpublished-fallback runs, and again before each tool call |
| 1   | Contracts and stores                                       | Not built                                                           | Both adapters pass one contract suite, including races                                                                          |
| 2   | Submit and review                                          | Not built                                                           | API and Studio work; snapshot survives edits and deletion of its source                                                         |
| 3   | Browse and install                                         | Not built                                                           | Two users complete submit → approve → find → install → edit → publish → run                                                     |
| 4   | Update notices                                             | Not built                                                           | Notice, diff and separate copy                                                                                                  |

Earlier versions of this page marked slices 0 to 4 as built and described how slices 3 and 4 differed from the design.
The code for slices 1 to 4 is in no branch or commit of this repository, so it was never pushed or merged here.

The draft access checks of slice 0 are tracked as done in AGE-89 and AGE-90.

## Decisions (all accepted as recommended)

1. **May every contributor install?** Recommended: yes, as the brief says. It lets non-admins own and publish agents.
   The alternative is that contributors request an install and an admin creates it.
2. **Apply the draft-run fix to all agents?** Recommended: yes. It is a security gap with or without the marketplace.
   Cost: a co-maintainer who cannot read a toolbox can no longer test a draft that uses it until given access.
3. **Also hide private tools in the catalog and agent list?** Recommended: yes for the catalog, in slice 0. Leave tool
   names in the agent list for a separate change, since Chat and other clients may use them.
4. **Allow listings that use private toolboxes or knowledge bases?** Recommended: yes, with a warning at submit.
   Refusing would be simpler, but visibility can change after approval, so hiding is needed anyway.
5. **May an admin approve their own submission?** Recommended: yes, matching today's rules and installs with one admin.
   The reviewer is shown on the listing.
