# The audit stream

`GET /api/audit/stream` returns sign-ins, account and configuration changes, runs, tool calls, approvals and writes in
one shape, each with a number. It is the same data whether you search it, pull it or have it pushed to you. The older
exports (`/api/audit/auth`, `/config`, `/toolbox-calls`, `/runs`) are unchanged.

## A record

```json
{
  "seq": 1042,
  "time": "2027-01-31T09:15:02.120Z",
  "category": "write",
  "action": "write.succeeded",
  "actor": "usr_…",
  "account": "usr_…",
  "target": "tickets_create_ticket",
  "result": "ok",
  "runID": "run_…",
  "agentID": "agt_…",
  "detail": { "effectID": "eff_…", "state": "succeeded" }
}
```

| Field      | Meaning                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------- |
| `seq`      | Assigned once. A record delivered again has the same number, so use it to drop repeats.     |
| `time`     | When it happened. Records of a run are numbered when it ends, so `time` may be older.       |
| `category` | `account`, `configuration`, `run`, `tool_call`, `approval` or `write`.                      |
| `action`   | The event type, such as `auth.signed_in`, `config.agent.published` or `approval.resolved`.  |
| `actor`    | User ID of the person: who signed in, changed, started the run or decided. Null if unknown. |
| `account`  | The account that acted in a run: the agent's own when it has one. Otherwise null.           |
| `target`   | What it was done to: a user, agent, run, setting or tool name.                              |
| `result`   | `ok`, `error`, `denied` or `unknown`.                                                       |
| `detail`   | Identifiers, fixed words, counts and times that depend on the category.                     |

Records never hold passwords, tokens, prompts, tasks, messages, tool arguments or output. Known secret values are
replaced with `***`.

To follow an approved write, read every record with its `runID`: the run names who started it, the approval names who
decided (`actor`) and for whom (`detail.askedFor`), and the tool call and write share `detail.effectID`.

## Search

`GET /api/audit/stream?category=write&actor=usr_…&from=…&to=…&limit=100` returns the newest records first. Filters:
`from`, `to`, `category`, `action`, `actor`, `account`, `target`, `result`, `runID`. While `next` is not null, send it
as `before` for older records.

Target: a filtered page of 100 records from one million answers within 500 ms on PostgreSQL.

## Pull

`GET /api/audit/stream?after=<seq>` returns records numbered above `seq`, oldest first. Start with `after=0`, then send
the returned `next`. Numbers only become visible in order, so nothing is skipped. Numbers may have gaps.

Create an access token with only the `audit` scope (an admin can). It can call this route and nothing else.

## Push

Set `auditPush` in the platform settings (`PUT /api/settings`) to `{ "url": "https://…", "secretName": "AUDIT_KEY" }`,
where `AUDIT_KEY` is an admin's secret. The server posts `{ "version": 1, "records": [ … ] }`, at most 100 records,
with the [Standard Webhooks](https://www.standardwebhooks.com) headers `webhook-id`, `webhook-timestamp` and
`webhook-signature`. A batch is done when you answer 2xx. Otherwise it is sent again, waiting up to five minutes
between tries, and nothing after it is sent first. A new receiver is sent from the last number already delivered, or
from the first record if none was.

## How the format may change

`version` is 1. Fields, categories, actions and `detail` keys may be added without changing it, so ignore what you do
not know. Removing or renaming a field, or changing what one means, raises the version.
