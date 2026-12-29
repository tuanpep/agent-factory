# Public API

The public API is the routes below. They are marked `public` in the route table
([contracts](../packages/contracts/src/api.ts)), and `apps/server/src/public-api.ts` builds their OpenAPI 3.1 document
with the generator in `packages/contracts/src/api-document.ts`. Nothing for administration, authentication, settings
or Studio editing is public.

The document is readable only when signed in. The server does not serve it yet; publishing it is separate work (AGE-54).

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
| `session.update`    | authenticated |
| `session.upload`    | authenticated |
| `wait.get`          | authenticated |
| `wait.list`         | authenticated |
| `wait.reply`        | authenticated |

## Compatibility

- Breaking: removing or renaming a route, field or enum value; making an input required or stricter; changing a type,
  status code or required permission.
- Not breaking: adding optional inputs, response fields or routes. Clients must ignore unknown fields.
- A deprecated route is marked (`deprecated` on the route entry) and kept at least 6 months, unless a security fix
  requires removing it sooner.
- The document has its own semantic version (`ApiDocument.VERSION`). A breaking change raises the major.
