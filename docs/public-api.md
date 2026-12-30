# Public API

The public API is the routes below. They are marked `public` in the route table
([contracts](../packages/contracts/src/api.ts)), and `apps/server/src/public-api.ts` builds their OpenAPI 3.1 document
with the generator in `packages/contracts/src/api-document.ts`. Nothing for administration, authentication, settings
or Studio editing is public.

The server serves the document at `GET /api/openapi.json` to a signed-in caller: a browser session or a token with
the `read` scope, not an agent API key. Its server address is `XONE_PUBLIC_ORIGIN`, or `/` when that is unset.
[`openapi.json`](openapi.json) is the committed copy; after changing a public route run
`bun run --cwd apps/server openapi write`. A test fails when the copy differs.

## Getting a token

A client authenticates with a personal access token, sent as `Authorization: Bearer xone_pat_…`. Create one in
Studio under Access tokens, or with `POST /api/tokens` from a signed-in session (below). The token is shown once,
lasts 90 days unless `expiresInDays` says otherwise (at most 365), and acts as you: it sees what you see.

## Scopes

| Scope   | Allows                                                                |
| ------- | --------------------------------------------------------------------- |
| `read`  | `GET` and `HEAD`.                                                     |
| `write` | Also the other methods, such as starting a run. Includes `read`.      |
| `admin` | Also administration, which is not public. Only an admin can grant it. |

An agent API key starts and reads runs of its own agent only. Each operation's `security` in the document says what
it takes.

## Errors

Every response that is not 2xx has the same body. `fields` names the invalid input of a `bad_request` or `conflict`.

```json
{ "error": { "code": "not_found", "message": "Run not found" } }
```

| Status | `code`                                 |
| ------ | -------------------------------------- |
| 400    | `bad_request`                          |
| 401    | `unauthorized`, `reauth_required`      |
| 403    | `forbidden`, `mfa_enrollment_required` |
| 404    | `not_found`                            |
| 409    | `conflict`                             |
| 429    | `rate_limited`                         |
| 500    | `internal`                             |
| 502    | `upstream`                             |

Every response carries `X-Request-Id`; give it when reporting a problem.

## Streaming

`GET /api/runs/{runID}/events` is a server-sent event stream. Each event is named `event`, and its `data` is one
`RunEvent` as JSON. It replays what is stored, follows the run, and ends after `run.finished`. A stored event's SSE
`id` is its `seq`: after a dropped connection, send the last one back as `Last-Event-ID` or `?after=<seq>`. Live-only
events have no `id` and are not replayed. Comment lines are heartbeats. Disconnecting does not stop the run.

## A first run with curl

Set `BASE` to the server's address and `ORIGIN` to an address whose host it allows. `jq` reads the answers. An account
with a second factor creates its token in Studio instead of the first two commands.

```bash
BASE=http://localhost:3001
ORIGIN=http://localhost:3001

curl -s -o /dev/null -c yd.cookies "$BASE/api/auth/login" -H "Origin: $ORIGIN" -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"your-password"}'
TOKEN=$(curl -s -b yd.cookies "$BASE/api/tokens" -H "Origin: $ORIGIN" -H 'content-type: application/json' \
  -d '{"name":"curl","scopes":["read","write"]}' | jq -r .token)

# The agents you can run.
AGENT=$(curl -s "$BASE/api/agents" -H "Authorization: Bearer $TOKEN" | jq -r '.[0].id')

# Start a run. It answers at once with status "running".
RUN=$(curl -s "$BASE/api/runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"agentID\":\"$AGENT\",\"task\":\"Say hello\"}" | jq -r .id)

# Follow it until it finishes, then read the result.
curl -sN "$BASE/api/runs/$RUN/events" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/api/runs/$RUN" -H "Authorization: Bearer $TOKEN" | jq '{status, answer, output}'
```

A run that needs a person stays `running`: list its requests with `GET /api/waits?runID=…` and answer with
`POST /api/waits/{waitID}/reply`.

## Routes

The policy column is the route's entry in [`apps/server/src/auth/policy.ts`](../apps/server/src/auth/policy.ts). A test
fails when this table, the marks and the policy disagree. `public` there means no session: `artifact.download` is
opened by its signed token.

| Route key           | Policy        |
| ------------------- | ------------- |
| `agent.get`         | authenticated |
| `agent.list`        | authenticated |
| `artifact.download` | public        |
| `artifact.link`     | authenticated |
| `artifact.list`     | authenticated |
| `run.artifacts`     | authenticated |
| `run.cancel`        | authenticated |
| `run.create`        | authenticated |
| `run.download`      | authenticated |
| `run.events`        | authenticated |
| `run.get`           | authenticated |
| `session.branch`    | authenticated |
| `session.create`    | authenticated |
| `session.get`       | authenticated |
| `session.list`      | authenticated |
| `session.remove`    | authenticated |
| `session.saveTasks` | authenticated |
| `session.tasks`     | authenticated |
| `session.update`    | authenticated |
| `session.upload`    | authenticated |
| `wait.get`          | authenticated |
| `wait.list`         | authenticated |
| `wait.reply`        | authenticated |

## Compatibility

- Breaking: removing or renaming a route, field or enum value; making an input required or stricter; changing a type,
  status code or required permission.
- Not breaking: adding optional inputs, response fields or routes. Clients must ignore unknown fields.
- The document has its own semantic version (`ApiDocument.VERSION`). A breaking change raises the major.

## Deprecation

- A retiring route gets `deprecated: { since: "YYYY-MM-DD" }` on its route entry. The document marks the operation
  `deprecated` with `x-deprecated-since`, and every response of the route carries a `Deprecation` header (RFC 9745).
- It keeps working for at least 6 months. After that it may be removed, raising the major version.
- A security fix may remove a route sooner: list it with the reason in `ApiCompatibility.SECURITY_REMOVALS`, and raise
  the major version.

CI compares a pull request's `openapi.json` with its base branch's
([`api-compatibility.ts`](../packages/contracts/src/api-compatibility.ts)) and fails on any other breaking change. It
reads shapes only: a change in behavior or meaning behind the same shape is for review to catch.
