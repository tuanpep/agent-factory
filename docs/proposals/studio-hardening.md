# Studio hardening: building, changing and unattending agents

Scope: the path from an admin editing an agent in Studio to that agent running unattended (Studio agent editor,
`@xone/builder` agent saves, triggers, agent API keys, route policy). Toolboxes, auth and registry versioning have their
own reviews (`toolbox-v2-auth-security.md`, `phase4-auth-security.md`, `registry-v2.md`). Reviewed against `dev` at
`bfd14e7`, dated 2026-12-20. Checked against the OWASP Top 10 for Agentic Applications 2026 (ASI01 goal hijack, ASI02
tool misuse, ASI03 identity and privilege abuse, ASI04 supply chain) and the OWASP AI Agent Security Cheat Sheet
("least agency", fail closed, approvals bound to the exact action).

## Revalidation at `560ec13`

Source inspection on 2026-12-21; no runtime checks were run. Priorities and proposals below preserve the original
review. Use this table, not the original ranking, to decide what still needs work.

| # | Status | Current evidence and follow-up |
| --- | --- | --- |
| 1 | Addressed on legacy update; conditional on draft writes | [Agent contract](../../packages/contracts/src/agent-spec.ts#L261) requires the client revision on `PUT`, while draft compare-and-set is optional. [Builder](../../packages/builder/src/builder.ts#L3546) forwards the supplied draft revision. Preserve stale-write tests and check other writers separately. |
| 2 | Addressed on HTTP create/update | [Agent handlers](../../apps/server/src/handlers/agent.ts) pass the actor; [Builder](../../packages/builder/src/builder.ts#L3522) writes it to published versions. Internal writes may still use `system`. |
| 3 | Addressed in rendering; residual model risk | [Trigger rendering](../../packages/contracts/src/trigger.ts#L208) separates webhook data; [Builder](../../packages/builder/src/builder.ts#L2185) starts tainted runs; [Studio](../../apps/studio/app/%28workspace%29/agents/_components/triggers-panel.tsx#L350) previews the block. Data separation does not make the model injection-proof. |
| 4 | Addressed by default; explicit policy can differ | [Settings](../../packages/contracts/src/settings.ts#L82) and [gate](../../packages/agent/src/permission.ts#L108) use effect-aware fallback; Studio shows an [effective risk summary](../../apps/studio/app/%28workspace%29/agents/_components/agent-editor.tsx#L866). Review explicit allow rules rather than assuming every installed policy is fail-closed. |
| 5 | Addressed with remaining policy choices | [Server](../../apps/server/src/server.ts#L186) checks self, grants and enabled service accounts; [Builder](../../packages/builder/src/builder.ts#L2206) supports explicit key run-as and expiry. Keys still default to the creator; [run reads](../../apps/server/src/handlers/run.ts#L17) are scoped to the key's own runs. |
| 6 | Addressed for named config actions; verify coverage by action | [Builder](../../packages/builder/src/builder.ts#L2228) records key events and has config audit writes for agents, triggers, providers and settings. [Policy](../../apps/server/src/auth/policy.ts#L185) exposes a separate admin config audit export. Do not infer every draft or label action is audited. |
| 7 | Partly addressed | [Agent routes](../../apps/server/src/handlers/agent.ts) separate draft, publish and test cases; [registry promotion](../../packages/builder/src/builder.ts#L3257) can gate on follower tests. [Agent label promotion](../../packages/builder/src/builder.ts#L3598) checks dependent compatibility, not the same test gate. Legacy save and auto-promotion remain. |
| 8 | Addressed for origin and policy | [Run contract](../../packages/contracts/src/run.ts#L65) records origin; [settings](../../packages/contracts/src/settings.ts#L133) default unattended asks to reject. The proposed notifications and reporting should be evaluated separately. |
| 9 | Partly addressed | [Policy](../../apps/server/src/auth/policy.ts#L101) requires admin-recent for agent edits, trigger create/update/rotate, key create, provider writes, toolbox publish/rollback/draft approval and registry create/update. Trigger remove, key revoke and registry publish/promote are admin; toolbox change requests have separate rules. |
| 10 | Partly addressed | [Server](../../apps/server/src/server.ts#L61) caps bodies; [Builder](../../packages/builder/src/builder.ts#L2133) checks per-trigger limits and optional timestamped signature verification. No request replay ledger is shown in that path; concurrency checking is not proof of an atomic multi-process cap. |
| 11 | Addressed for listed bounds | [Agent bounds](../../packages/contracts/src/agent-spec.ts#L346) limit text and ref counts; [settings](../../packages/contracts/src/settings.ts#L45) cap steps and tokens. The current bounds, not the original proposed numbers, govern. |
| 12 | Partly addressed | [Policy](../../apps/server/src/auth/policy.ts#L101) restricts full spec, history, diff, triggers and key listing to admins; draft read has its own authenticated policy. A per-agent membership policy is not established by those route roles. |
| 13 | Addressed at save boundary | [Agent handlers](../../apps/server/src/handlers/agent.ts) and [trigger/key handlers](../../apps/server/src/handlers/trigger.ts) return typed invalid fields. Field placement still depends on Studio mapping. |
| 14 | Partly addressed | [Trigger input](../../packages/contracts/src/trigger.ts#L461) refuses new pins; old stored pins can remain and [dispatch](../../packages/builder/src/builder.ts#L2118) does not apply them. Trigger label/version selection remains a proposal. |
| 15 | Partly addressed | [Studio config](../../apps/studio/next.config.ts) sets HSTS and an API `frame-ancestors` CSP. Page-level script and connect CSP are not configured there. |

## Original strengths at `bfd14e7`

- Every agent write compiles first; a spec that cannot run is stored nowhere. Dependents are recompiled before a save
  that would break them (`saveAgent`, `packages/builder/src/builder.ts:1807`).
- Agent create/update/remove are admin-only in `apps/server/src/auth/policy.ts`; unknown routes are denied.
- Published agent versions are immutable with content hashes, and runs pin the parts they used (Registry v2 phase 1).
- Webhook secrets and agent keys are stored as SHA-256 digests and compared in constant time
  (`trigger-store/tokens.ts`); agent keys can only call `run.create` (`auth/middleware.ts:181`).
- The Studio editor has a dirty guard, a conflict alert and a saved "effective configuration" view.
- Studio sends `frame-ancestors 'none'`, `nosniff`, `X-Frame-Options: DENY`; the `/api` proxy refuses foreign `Host`
  and cross-site writes.

## Original findings, ranked

| #   | Finding                                                                                                                                                                                                 | Where                                                                       | Risk (OWASP)        | Severity |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------- | -------- |
| 1   | Two Studio editors silently overwrite each other. `agents.update` uses the builder's in-memory revision, not the one the client loaded; `AgentSpec.Input` carries no revision. Conflicts only fire across server processes. | `builder.ts:852`, `contracts/src/agent-spec.ts`                             | integrity           | P0       |
| 2   | Agent versions are always authored by `"system"`: the agent handlers never pass the actor to `create`/`update`, so history and diff cannot say who changed a prompt or permission rule.                   | `apps/server/src/handlers/agent.ts:12,22`                                   | accountability      | P0       |
| 3   | Webhook bodies are spliced raw into the task text. A field like `{{ ticket.subject }}` can carry instructions, and the run is unattended, runs as `runAs`, and uses the default permissions.             | `contracts/src/trigger.ts` `render`, `builder.ts:1155`                      | ASI01 goal hijack   | P0       |
| 4   | Default permission is `"*": "allow"` (only `write_file` asks). Toolbox HTTP operations default to `effect: "unsafe"`, yet run without approval unless a policy says otherwise. Not fail-closed.             | `contracts/src/settings.ts` `permission`, `agent/src/tool.ts:95`             | ASI02 tool misuse   | P0       |
| 5   | A trigger can run as any enabled user (`runAs`), and per-user toolbox auth then uses that user's OAuth connections and secrets without their consent. Agent API keys likewise run as the admin who created them. | `handlers/trigger.ts:14`, `builder.ts:1135,1161`, `handlers/run.ts:41`      | ASI03 identity abuse | P1       |
| 6   | Changes to agents, triggers, agent keys, providers and settings are not audited. The audit store covers auth facts only; agent key creation is not even `token.created`.                                | `contracts/src/audit.ts` `AuthType`                                         | accountability      | P1       |
| 7   | Every save publishes and goes live for every session on the next run. No draft, no test run before publish, no checks gate. (Planned: `ym9.3`, `ym9.4`.)                                                  | `saveAgent`                                                                 | change safety       | P1       |
| 8   | Unattended runs (cron, webhook, agent key) have no run origin, so `ask` waits `permissionTimeoutSeconds` (600 s) for a person who may never look, and audit cannot tell them apart from Chat runs.         | `Run.CreateInput`, `settings.permissionTimeoutSeconds`                      | ASI02 / ops         | P1       |
| 9   | Agent-building routes are `admin`, not `admin-recent`, although an agent edit (prompt, rules, tools) is as powerful as `settings.update`, and an agent key or webhook secret is a credential.             | `auth/policy.ts` `agent.*`, `trigger.*`, `agentKey.create`, `toolbox.publish` | privilege          | P1       |
| 10  | Webhooks have no rate limit, size cap, replay protection (timestamp + HMAC) or per-trigger concurrency limit; one leaked secret can fan out unbounded runs and cost.                                     | `trigger.webhook`                                                           | cost / DoS          | P1       |
| 11  | Spec fields are unbounded: `prompt`, `description`, `name` length, `tools`/`subagents`/`policies` counts, `limits.maxSteps` and `budget.maxTokens` have no platform maximum.                             | `contracts/src/agent-spec.ts`                                               | cost / DoS          | P2       |
| 12  | Every signed-in user can read every full spec (`agent.specs`, `agent.get`, versions, diff), including prompts, rules, triggers list and agent key metadata. There is no per-agent "who may use" either.   | `auth/policy.ts`                                                            | data exposure       | P2       |
| 13  | Save errors are flattened to one `bad_request` string, so Studio cannot put them on the right field.                                                                                                     | `handlers/agent.ts` `invalid`                                               | UX                  | P2       |
| 14  | A trigger's `version` pin is stored but ignored: cron and webhook starts never pass it (run start has no version yet).                                                                                  | `builder.ts:1132,1158`                                                      | change safety       | P2       |
| 15  | Studio CSP is only `frame-ancestors`; no `script-src`/`connect-src`, no HSTS in production.                                                                                                             | `apps/studio/next.config.ts`                                                | XSS blast radius    | P3       |

## Original proposals

### 1. Optimistic concurrency from the client (P0, finding 1)

- `AgentSpec.Detail` returns `revision`; `PUT /api/agents/:id` requires it (body `expectedRevision` or `If-Match`).
  The builder compares against the client value, not `specRevisions`. Studio already handles the 409 body.
- Same fix for any other config PUT that trusts the server-side revision (check registry items, providers, triggers).
- Test: two clients load revision N, the second save gets 409 with `current`.

### 2. Real authorship (P0, finding 2)

- Pass `Middleware.actorOf(c)` to `agents.create/update/remove`; make `actor` required on those builder methods so
  the compiler catches the next omission. Versions show the user; `"system"` only for migrations.

### 3. Untrusted trigger input (P0, finding 3)

- Render webhook values into a fenced data section, not the instruction text: the task becomes the template's fixed
  text plus `<webhook_data>` JSON of the fields the template names, with a system note that it is data.
- Record `run.origin = { kind: "webhook", triggerID }` (see 8) so the engine can apply the unattended policy.
- Studio trigger form shows "These fields come from outside callers" and previews the rendered task.

### 4. Fail-closed tool permissions (P0, finding 4)

- New default ruleset: `effect: "read"` tools allow, `idempotent`/`unsafe` ask. Express it as an effect-aware rule
  (`{ "effect:unsafe": "ask" }`) or derive it in the gate, so admins can still relax it per agent or policy.
- Migration step keeps existing stored settings as they are and shows a Studio warning on agents whose effective rules
  let `unsafe` tools run unasked.
- Studio agent editor: a "risk summary" in the effective view — which unsafe tools run without approval, which use
  per-user auth, which agents it can delegate to.

### 5. Run-as consent and service identities (P1, finding 5)

- `runAs` must be the trigger author, or a user who has granted that agent "run as me" (a revocable grant stored with
  the user), or a new non-login service account. Per-user auth in a service-account run fails unless the ref says
  `allowShared`.
- Agent keys get an explicit run-as (default: a service account per agent), an optional expiry, and `run.get` /
  `run.events` scoped to runs the key started, so integrations can read results.

### 6. Configuration audit (P1, finding 6)

- Extend the audit store with `config.*` facts: `agent.saved`, `agent.removed`, `trigger.saved|removed|rotated`,
  `agent_key.created|revoked`, `provider.saved|removed`, `settings.updated`, `ceiling.set`, each with actor, target ID,
  version or hash, never values. Studio audit page gets a "Configuration" tab.

### 7. Draft, test, publish (P1, finding 7)

- Already designed in `registry-v2.md` (`ym9.3` agent drafts and labels, `ym9.4` checks, test cases, promotion gate).
  Hardening asks that the static checks include findings 4 and 11 (unsafe-without-ask, missing budget on unattended
  agents, subagent with broader tools than parent) and that triggers follow a label, not the live draft.

### 8. Run origin and unattended policy (P1, finding 8)

- `Run.Info.origin: { kind: "chat" | "api" | "cron" | "webhook" | "agent_key"; triggerID?; keyID? }`, set by the
  server, never by the caller.
- Settings `unattended: { onAsk: "reject" | "wait", waitSeconds }`, default `reject` with feedback to the model, plus
  a notification to the run's owner when it waits. Audit and usage group by origin.

### 9. Step-up for agent building (P1, finding 9)

- Move `agent.create/update/remove`, `trigger.create/update/rotate`, `agentKey.create`, `provider.*` writes,
  `toolbox.publish/rollback/approve` and `registry.create/update` to `admin-recent`. Studio already has the reauth
  flow used by settings.

### 10. Webhook abuse limits (P1, finding 10)

- Per-trigger rate limit (reuse `rate-limit.ts`), body cap (64 KiB), max concurrent runs per trigger, and optional
  signed mode: `X-Trigger-Signature: t=<unix>,v1=<HMAC-SHA256(secret, t.body)>` with a 5-minute window and the
  digest of `t.body` remembered to refuse replays. Respond 404 for both unknown trigger and bad secret.

### 11. Spec bounds (P2, finding 11)

- Contract limits: `name` ≤ 64, `description` ≤ 2 000, `prompt` ≤ 100 000 characters, ≤ 64 tool refs, ≤ 32 each of
  skills, prompts, policies and subagents. Settings gain `limits.maxStepsCeiling` and `maxTokensCeiling` that clamp the
  agent's own values at compile time and show as warnings.

### 12. Read scope for specs (P2, finding 12)

- Chat needs `agent.list` summaries only. Make `agent.specs`, `agent.get` full spec, versions, diff, `trigger.list`
  and `agentKey.list` admin (or a future `builder` role). Later: `AgentSpec.access` (`org` | user/group list) checked
  at run start.

### 13. Field errors (P2, finding 13)

- Return the typed validation envelope with `fields: FieldError[]` (as the 409 body already does) for agent, trigger
  and key saves; Studio maps them with `mapError`.

### 14. Trigger version pins (P2, finding 14)

- Until `ym9.3` lands, refuse `version` on trigger input (or hide it in Studio) so nobody relies on a pin that does
  nothing; after `ym9.3`, triggers pass `{ label | version }` to run start.

### 15. Studio CSP (P3, finding 15)

- Nonce-based `script-src 'self' 'nonce-…' 'strict-dynamic'`, `connect-src 'self'`, `object-src 'none'`,
  `base-uri 'none'`, and `Strict-Transport-Security` when served over HTTPS. Same for Chat.

## Original suggested order

1. Proposals 1, 2 (small, fix silent data loss and missing authorship).
2. Proposals 4 and 3, then 8 (close the unattended prompt-injection path).
3. Proposals 9, 6, 10, 5.
4. Registry v2 phases 3–4 (proposal 7), then 11–15.

## Tracking

Beads epic "Studio hardening: building and unattended agents" (see `bd list --label studio-hardening`).

## Sources

- [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/)
- [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html)
- [Human approval is not a security boundary unless it is bound to the exact action](https://hackernoon.com/human-approval-is-not-a-security-boundary-unless-it-is-bound-to-the-exact-action-being-approved-enf)
- [Guidewire: securing a claim summarization agent](https://docs.guidewire.com/security/secure-ai-agents/securing-a-claim-summarization-agent)
