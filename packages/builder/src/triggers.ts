export * as Triggers from "./triggers"

import { Engine } from "@xone/agent/engine"
import type { Store } from "@xone/agent/store"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Integration } from "@xone/contracts/integration"
import type { Run } from "@xone/contracts/run"
import { TokenUsage } from "@xone/contracts/token-usage"
import { Trigger } from "@xone/contracts/trigger"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Artifacts } from "./artifacts"
import type { Builder } from "./builder"
import { conflictFields, message, zodErrors } from "./domains/shared"
import { Hash } from "./hash"
import { Integrations } from "./integrations"
import { PersonalAgents } from "./personal-agents"
import { RateLimit } from "./rate-limit"
import { Revision } from "./revision"
import { TriggerSignature } from "./trigger-signature"
import type { TriggerStore } from "./trigger-store"
import { Tokens } from "./trigger-store/tokens"
import type { Workspaces } from "./workspaces"

/** Everything triggers, bindings and agent keys need from the Builder. */
export interface Input {
  store: TriggerStore.Store
  rateLimit: RateLimit.Store
  authorizeRunAs?: Builder.Options["authorizeRunAs"]
  /** True when background work of this agent uses the agent's own account. */
  actsAsAgent?: (agentID: string) => boolean
  principalOf?: (agentID: string) => string | undefined
  /** Personal agents and what their owner may still do with them. */
  personal?: Pick<PersonalAgents.Service, "owner" | "allowed" | "require">
  principalActive?: (principalID: string) => Promise<boolean>
  listAccounts?: Builder.Options["listAccounts"]
  workspaces: Pick<
    Workspaces.Service,
    "mayManageAutomation" | "enforced" | "assertWritable" | "workspaceOf" | "memberOfAgent" | "place"
  >
  runs: Pick<Store.Store, "runningForTrigger" | "getSession" | "get">
  engine: () => Engine.Engine
  artifacts: Artifacts.Service | undefined
  hasAgent: (agentID: string) => boolean
  versionRecord: (agentID: string, version: number) => AgentStore.VersionRecord | undefined
  admitRun: Builder.Info["admitRun"]
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
}

export function create(deps: Input) {
  const { store, rateLimit, workspaces, runs, serialize, recordConfig } = deps
  const integrations = Integrations.create({
    store,
    engine: deps.engine,
    artifacts: deps.artifacts,
    outputSchema: (agentID, version) => deps.versionRecord(agentID, version)?.spec.io?.output?.schema,
  })
  const authorizeRunAs =
    deps.authorizeRunAs ??
    (async (actorID: string, runAs: string) =>
      actorID === runAs ? undefined : "runAs must be yourself, a user who granted you run-as, or a service account")
  /** A personal agent's automation stops when its owner loses the right. */
  const lostRight = async (agentID: string) => {
    const owner = deps.personal?.owner(agentID)
    return owner !== undefined && !(await deps.personal!.allowed(owner))
  }
  /** Before new automation of a personal agent: the owner has the right and it runs as nobody else. */
  const personalRunAs = async (agentID: string, runAs: string, right: PersonalAgents.Right) => {
    const owner = deps.personal?.owner(agentID)
    if (owner === undefined) return undefined
    await deps.personal!.require(owner, right)
    return runAs === owner ? undefined : "A personal agent runs only as its owner"
  }
  /** Not revoked, not expired, and its creator may still run as its user. */
  const liveKey = async (key: Trigger.Key) =>
    key.revokedAt === null &&
    (key.expiresAt === null || Date.parse(key.expiresAt) > Date.now()) &&
    !(await authorizeRunAs(key.createdBy, key.runAs)) &&
    !(await lostRight(key.agentID))
  const triggerRunAsError = async (trigger: Trigger.Info) => {
    if (await lostRight(trigger.agentID)) return PersonalAgents.REFUSAL
    const owner = deps.personal?.owner(trigger.agentID)
    if (owner !== undefined && deps.principalActive && !(await deps.principalActive(owner)))
      return "The owner's account is not active"
    if (deps.actsAsAgent?.(trigger.agentID)) {
      const principal = deps.principalOf?.(trigger.agentID)
      if (!principal || (deps.principalActive && !(await deps.principalActive(principal))))
        return "The agent's account is not active"
      return runAsWorkspaceError(trigger.agentID, principal)
    }
    if (trigger.runAsBy === undefined) return "Trigger has no recorded run-as authority; save it again"
    return (await authorizeRunAs(trigger.runAsBy, trigger.runAs)) ?? runAsWorkspaceError(trigger.agentID, trigger.runAs)
  }
  /** Refuses at save a session that no firing could continue. `admitRun` decides again on every firing. */
  const sessionErrors = async (agentID: string, input: Trigger.Input) => {
    if (input.session?.mode !== "continue" || !input.enabled) return undefined
    const session = await runs.getSession(input.session.sessionID)
    const last = session?.lastRunID ? await runs.get(session.lastRunID) : undefined
    if (session?.userID === input.runAs && (last?.agentID ?? session.agentID) === agentID) return undefined
    return [{ path: ["session", "sessionID"], message: "Choose a session of this agent that the runAs user owns" }]
  }
  /** `admitRun` for a firing that continues a session: it names the session and says what a busy one means. */
  const admitInto = (session: ContinuedSession | undefined): Builder.Info["admitRun"] =>
    session
      ? (caller, request) =>
          deps.admitRun(caller, { ...request, sessionID: session.sessionID }).then((admitted) => ({
            ...admitted,
            start: { ...admitted.start, whenBusy: session.whenBusy === "skip" ? "refuse" : "queue" },
          }))
      : deps.admitRun
  const requireAutomation = (agentID: string, actor: Auth.Actor) => {
    if (!workspaces.mayManageAutomation(agentID, actor)) throw new Access.ForbiddenError("Admin role required")
  }
  /** A person's own personal agent, the only one they may schedule without automation rights. */
  const requireOwner = (agentID: string, actor: Auth.Actor) => {
    if (deps.personal?.owner(agentID) !== actor.id) throw new Access.ForbiddenError("Only its owner may schedule it")
  }
  /** Checked each time automation starts a run, so automation stops once its user left or the workspace closed. */
  async function runAsWorkspaceError(agentID: string, runAs: string) {
    if (!workspaces.enforced()) return undefined
    return requireRunAsMember(agentID, runAs).then(
      () => undefined,
      (cause: unknown) => {
        if (cause instanceof Access.ForbiddenError) return cause.message
        throw cause
      },
    )
  }
  const requireRunAsMember = async (agentID: string, runAs: string) => {
    if (!workspaces.enforced()) return
    workspaces.assertWritable(workspaces.workspaceOf("agent", agentID))
    const account = (await (deps.listAccounts?.() ?? Promise.resolve([]))).find((item) => item.id === runAs)
    if (account?.role === "admin") return
    if (!workspaces.memberOfAgent(agentID, runAs))
      throw new Access.ForbiddenError("runAs must be a member of this workspace")
  }

  const managed = (
    guard: (agentID: string, actor: Auth.Actor) => void,
  ): Pick<Builder.Info["triggers"], "list" | "create" | "update" | "remove" | "rotateSecret"> => ({
    list: async (agentID, actor) => {
      if (actor) guard(agentID, actor)
      return store.list(agentID)
    },
    create: (agentID, input, actor) =>
      serialize(async () => {
        guard(agentID, actor)
        const parsed = Trigger.Input.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        if (!deps.hasAgent(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
        const data = parsed.data
        const runAsError =
          (await authorizeRunAs(actor.id, data.runAs)) ??
          // Switching a trigger off needs no right, so its owner can always stop it.
          (data.enabled ? await personalRunAs(agentID, data.runAs, "schedule") : undefined)
        if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
        await requireRunAsMember(agentID, data.runAs)
        const invalidSession = await sessionErrors(agentID, data)
        if (invalidSession) return { errors: invalidSession }
        const now = new Date().toISOString()
        const secret = data.kind === "webhook" ? Tokens.secret("xwh_") : undefined
        const nextRunAt =
          data.kind === "cron" && data.enabled && data.schedule
            ? (Trigger.nextRun(data.schedule, now, data.timeZone) ?? null)
            : null
        const trigger = Trigger.Info.parse({
          ...data,
          runAsBy: actor.id,
          id: Id.create("trigger"),
          agentID,
          createdAt: now,
          updatedAt: now,
        })
        const entry = await store.create({
          trigger,
          secretHash: secret === undefined ? null : Tokens.digest(secret),
          nextRunAt,
          lastRunAt: null,
        })
        await workspaces.place("trigger", trigger.id, workspaces.workspaceOf("agent", agentID))
        await recordConfig(
          "config.trigger.created",
          actor.id,
          trigger.id,
          entry.revision,
          Hash.sha256(entry.value.trigger),
        )
        return { trigger: entry.value.trigger, ...(secret === undefined ? {} : { secret }) }
      }),
    update: (agentID, triggerID, input, actor) =>
      serialize(async () => {
        guard(agentID, actor)
        const current = await store.record(triggerID)
        if (!current || current.value.trigger.agentID !== agentID) return undefined
        const parsed = Trigger.Input.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const data = parsed.data
        const runAsError =
          (await authorizeRunAs(actor.id, data.runAs)) ??
          // Switching a trigger off needs no right, so its owner can always stop it.
          (data.enabled ? await personalRunAs(agentID, data.runAs, "schedule") : undefined)
        if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
        await requireRunAsMember(agentID, data.runAs)
        const invalidSession = await sessionErrors(agentID, data)
        if (invalidSession) return { errors: invalidSession }
        const now = new Date().toISOString()
        const previous = current.value
        let secret: string | undefined
        let secretHash: string | null
        if (data.kind === "webhook") {
          if (previous.secretHash === null) {
            secret = Tokens.secret("xwh_")
            secretHash = Tokens.digest(secret)
          } else {
            secretHash = previous.secretHash
          }
        } else {
          secretHash = null
        }
        const nextRunAt =
          data.kind === "cron" && data.enabled && data.schedule
            ? (Trigger.nextRun(data.schedule, now, data.timeZone) ?? null)
            : null
        const trigger = Trigger.Info.parse({
          ...data,
          runAsBy: actor.id,
          id: previous.trigger.id,
          agentID,
          createdAt: previous.trigger.createdAt,
          updatedAt: now,
        })
        try {
          const entry = await store.update(
            { trigger, secretHash, nextRunAt, lastRunAt: previous.lastRunAt ?? null },
            current.revision,
          )
          await recordConfig(
            "config.trigger.updated",
            actor.id,
            trigger.id,
            entry.revision,
            Hash.sha256(entry.value.trigger),
          )
          return { trigger: entry.value.trigger, ...(secret === undefined ? {} : { secret }) }
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const latest = cause.current as Revision.Entry<TriggerStore.TriggerRecord> | undefined
          return {
            conflict: {
              fields: conflictFields("The trigger changed in storage; reload and retry."),
              current: latest?.value.trigger,
            },
          }
        }
      }),
    remove: (agentID, triggerID, actor) =>
      serialize(async () => {
        guard(agentID, actor)
        const current = await store.record(triggerID)
        if (!current || current.value.trigger.agentID !== agentID) return false
        const removed = await store.remove(triggerID)
        if (!removed) return false
        await recordConfig(
          "config.trigger.removed",
          actor.id,
          triggerID,
          current.revision,
          Hash.sha256(current.value.trigger),
        )
        return true
      }),
    rotateSecret: (agentID, triggerID, actor) =>
      serialize(async () => {
        guard(agentID, actor)
        const current = await store.record(triggerID)
        if (!current || current.value.trigger.agentID !== agentID || current.value.trigger.kind !== "webhook")
          return undefined
        const secret = Tokens.secret("xwh_")
        const trigger = { ...current.value.trigger, updatedAt: new Date().toISOString() }
        try {
          const entry = await store.update(
            { ...current.value, trigger, secretHash: Tokens.digest(secret) },
            current.revision,
          )
          await recordConfig(
            "config.trigger.secret_rotated",
            actor.id,
            trigger.id,
            entry.revision,
            Hash.sha256(entry.value.trigger),
          )
          return { trigger: entry.value.trigger, secret }
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const latest = cause.current as Revision.Entry<TriggerStore.TriggerRecord> | undefined
          return {
            conflict: {
              fields: conflictFields("The trigger changed in storage; reload and retry."),
              current: latest?.value.trigger,
            },
          }
        }
      }),
  })

  const api: Pick<Builder.Info, "triggers" | "personalTriggers" | "integrations" | "agentKeys"> = {
    personalTriggers: managed(requireOwner),
    triggers: {
      ...managed(requireAutomation),
      runDue: async (nowInput = new Date()) => {
        const now = typeof nowInput === "string" ? new Date(nowInput) : nowInput
        if (Number.isNaN(now.getTime())) return { started: [], failed: [] }
        const nowIso = now.toISOString()
        const started: string[] = []
        const failed: { triggerID: string; message: string }[] = []
        for (const item of await store.due(nowIso)) {
          const { trigger } = item
          if (trigger.kind !== "cron" || !trigger.enabled || !trigger.schedule) continue
          const nextRunAt = Trigger.nextRun(trigger.schedule, now, trigger.timeZone)
          if (!nextRunAt) continue
          // Only the process that wins the compare-and-swap on this due cursor starts the run.
          if (!(await store.claim(trigger.id, item.dueAt, nextRunAt, nowIso))) continue
          try {
            const runAsError = await triggerRunAsError(trigger)
            if (runAsError) {
              failed.push({ triggerID: trigger.id, message: runAsError })
              continue
            }
            const session = continued(trigger)
            // A queued message starts no run, and one session never has more than one going.
            if (
              session?.whenBusy !== "queue" &&
              (await runs.runningForTrigger(trigger.id)) >= trigger.maxConcurrentRuns
            ) {
              failed.push({ triggerID: trigger.id, message: "Trigger has too many concurrent runs" })
              continue
            }
            const inputs = Trigger.resolveInputs(trigger.inputs, {
              now: nowIso,
              lastRunAt: item.lastRunAt ?? null,
            })
            const { run } = await retryQueued(session, () =>
              integrations.start(
                { transport: "cron", triggerID: trigger.id, runAs: trigger.runAs },
                {
                  ...(trigger.taskTemplate === undefined ? {} : { task: trigger.taskTemplate }),
                  ...(inputs === undefined ? {} : { inputs }),
                  agentID: trigger.agentID,
                  // A bound trigger's occurrence is its request identity, so it runs once.
                  requestID: item.dueAt,
                  payload: { dueAt: item.dueAt },
                },
                admitInto(session),
              ),
            )
            started.push(run.id)
          } catch (cause) {
            failed.push({
              triggerID: trigger.id,
              message: cause instanceof Engine.BusyError ? `Skipped: ${cause.message}` : message(cause),
            })
          }
        }
        return { started, failed }
      },
      webhook: (triggerID, secret, rawBody, proof) =>
        serialize(async () => {
          const missing: Builder.WebhookOutcome = { error: "not_found", message: "No webhook trigger with that ID" }
          const current = await store.record(triggerID)
          if (!current) return missing
          const { trigger, secretHash } = current.value
          if (trigger.kind !== "webhook" || !trigger.enabled) return missing
          if (!secretHash || secret.length === 0 || !Tokens.equal(Tokens.digest(secret), secretHash)) return missing
          if (trigger.requireSignature) {
            const { timestamp, signature, rawBody: signedBody } = proof ?? {}
            if (timestamp === undefined || signature === undefined || signedBody === undefined) return missing
            if (!TriggerSignature.verify(secret, timestamp, signedBody, signature)) return missing
          }
          const runAsError = await triggerRunAsError(trigger)
          if (runAsError) return { error: "bad_request", message: runAsError }
          const limit = await rateLimit.hit(RateLimit.key("webhook", "trigger", triggerID), {
            maxRequests: trigger.rateLimitPerMinute,
            windowMs: 60_000,
          })
          if (limit.blocked)
            return {
              error: "rate_limited",
              message: "Webhook trigger is rate limited; try again later.",
              retryAfterSeconds: limit.retryAfterSeconds,
            }
          const body = Trigger.WebhookBody.safeParse(rawBody)
          if (!body.success)
            return { error: "bad_request", message: body.error.issues.map((issue) => issue.message).join("; ") }
          const session = continued(trigger)
          const refused = (cause: unknown): Extract<Builder.WebhookOutcome, { error: string }> => {
            // Nothing was stored, so the sender may deliver it again.
            if (cause instanceof Engine.BusyError) return { error: "conflict", message: cause.message }
            // The sender holds only the webhook secret, so it learns nothing about the session.
            if (session && cause instanceof Access.SessionNotFoundError)
              return { error: "bad_request", message: "This trigger can no longer continue its session" }
            if (session && cause instanceof Engine.ConflictError)
              return { error: "bad_request", message: "The session no longer uses this trigger's agent" }
            if (
              cause instanceof Access.NotPublishedError ||
              cause instanceof Engine.ConflictError ||
              cause instanceof Engine.UnknownError ||
              cause instanceof Engine.InputError
            )
              return { error: "bad_request", message: message(cause) }
            if (cause instanceof Integrations.RequestConflictError)
              return { error: "conflict", message: message(cause) }
            if (cause instanceof Engine.RunLimitError) return { error: "rate_limited", message: cause.message }
            throw cause
          }
          const caller: Builder.RunCaller = { transport: "webhook", triggerID, runAs: trigger.runAs }
          const identity = { agentID: trigger.agentID, requestID: proof?.requestID, payload: body.data }
          // A redelivery of a bound request answers before the template, limits or releases are looked at again.
          const bound = await integrations.constrain(caller, identity).catch(refused)
          if (bound && "error" in bound) return bound
          // A message added to a conversation cannot be taken back, so a redelivery has to be recognisable.
          const requestID = session && !bound ? Integration.RequestID.safeParse(proof?.requestID) : undefined
          if (requestID && !requestID.success)
            return {
              error: "bad_request",
              message: `A webhook that continues a session needs a request ID: send ${Integration.REQUEST_ID_HEADER} with up to 200 letters, digits or . _ : ~ -`,
            }
          const once =
            bound ??
            (requestID && {
              identity: {
                caller: Integrations.scopeOf({ kind: "trigger", triggerID: trigger.id }),
                id: requestID.data,
                digest: Hash.sha256({ agentID: trigger.agentID, payload: body.data }),
              },
            })
          const delivered = async (started: Integrations.Started): Promise<Builder.WebhookOutcome> => {
            if (bound)
              return { run: await integrations.project(started.run, bound.binding), replayed: started.replayed }
            // The run may hold a conversation and another person's message, so only its receipt goes back.
            return session ? { run: receipt(started.run), replayed: started.replayed } : { run: started.run }
          }
          const previous = once && (await integrations.replay(once).catch(refused))
          if (previous) return "error" in previous ? previous : delivered(previous)
          let task: string | undefined
          if (trigger.taskTemplate !== undefined) {
            const rendered = Trigger.render(trigger.taskTemplate, body.data)
            if ("error" in rendered) return { error: "bad_request", message: rendered.error }
            task = rendered.text
          }
          const map = trigger.inputMap
          const hasMap = map !== undefined && Object.keys(map).length > 0
          const mapped = hasMap && map !== undefined ? Trigger.mapBody(body.data, map) : { inputs: {} }
          if ("error" in mapped) return { error: "bad_request", message: mapped.error }
          const fixed = Trigger.resolveInputs(trigger.inputs, {
            now: new Date().toISOString(),
            lastRunAt: null,
          })
          const inputs = fixed === undefined && !hasMap ? undefined : { ...(fixed ?? {}), ...mapped.inputs }
          const launch = async () => {
            const admitted = await admitInto(session)(caller, {
              ...(task === undefined ? {} : { task }),
              ...(inputs === undefined ? {} : { inputs }),
              ...identity,
            })
            if (session?.whenBusy !== "queue" && (await runs.runningForTrigger(triggerID)) >= trigger.maxConcurrentRuns)
              return undefined
            return integrations.launch(once, { ...admitted.start, ...(once ? { request: once.identity } : {}) })
          }
          return retryQueued(session, launch).then(
            (started) =>
              started
                ? delivered(started)
                : {
                    error: "rate_limited" as const,
                    message: "Webhook trigger has too many concurrent runs; try again later.",
                  },
            refused,
          )
        }),
    },
    integrations: {
      list: async (agentID, actor) => {
        if (actor) requireAutomation(agentID, actor)
        return store.listBindings(agentID)
      },
      create: (agentID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const parsed = Integration.BindingInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!deps.hasAgent(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const { caller, version } = parsed.data
          const target =
            caller.kind === "agent_key" ? await store.getKey(caller.keyID) : await store.get(caller.triggerID)
          if (target?.agentID !== agentID || ("revokedAt" in target && target.revokedAt !== null))
            return { errors: [{ path: ["caller"], message: "Name a live key or a trigger of this agent" }] }
          const owner = deps.personal?.owner(agentID)
          if (owner !== undefined) await deps.personal!.require(owner, "create")
          if (!deps.versionRecord(agentID, version)?.release)
            return { errors: [{ path: ["version"], message: `Version ${version} of this agent is not published` }] }
          const binding = Integration.Binding.parse({
            ...parsed.data,
            id: Id.create("binding"),
            agentID,
            createdBy: actor.id,
            createdAt: new Date().toISOString(),
            revokedAt: null,
          })
          if (!(await store.createBinding(binding)))
            return { errors: [{ path: ["caller"], message: "This caller already has a binding; revoke it first" }] }
          await workspaces.place("binding", binding.id, workspaces.workspaceOf("agent", agentID))
          await recordConfig("config.binding.created", actor.id, binding.id, version, Hash.sha256(binding))
          return { binding }
        }),
      revoke: (agentID, bindingID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const at = new Date().toISOString()
          const revoked = await store.revokeBinding(agentID, bindingID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.binding.revoked", actor.id, revoked.id, revoked.version, Hash.sha256(revoked))
          return revoked
        }),
      authorize: integrations.authorize,
      start: (caller, request, traceLink) => integrations.start(caller, request, deps.admitRun, traceLink),
      project: integrations.project,
      status: integrations.status,
    },
    agentKeys: {
      list: async (agentID, actor) => {
        if (actor) requireAutomation(agentID, actor)
        return store.listKeys(agentID)
      },
      create: (agentID, input, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const parsed = Trigger.KeyCreateInput.safeParse(input)
          if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
          if (!deps.hasAgent(agentID)) return { errors: [{ path: ["agentID"], message: `Unknown agent '${agentID}'` }] }
          const runAs = parsed.data.runAs ?? actor.id
          const runAsError = (await authorizeRunAs(actor.id, runAs)) ?? (await personalRunAs(agentID, runAs, "create"))
          if (runAsError) return { errors: [{ path: ["runAs"], message: runAsError }] }
          await requireRunAsMember(agentID, runAs)
          const key = Tokens.secret("xak_")
          const now = new Date()
          const createdAt = now.toISOString()
          const expiresAt =
            parsed.data.expiresInDays === undefined
              ? null
              : new Date(now.getTime() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
          const info = Trigger.Key.parse({
            id: Id.create("agentKey"),
            agentID,
            name: parsed.data.name,
            runAs,
            createdBy: actor.id,
            createdAt,
            expiresAt,
            lastUsedAt: null,
            revokedAt: null,
          })
          await store.createKey(info, Tokens.digest(key))
          await workspaces.place("agentKey", info.id, workspaces.workspaceOf("agent", agentID))
          await recordConfig("config.key.created", actor.id, info.id, null, Hash.sha256(info))
          return { key, info }
        }),
      revoke: (agentID, keyID, actor) =>
        serialize(async () => {
          requireAutomation(agentID, actor)
          const at = new Date().toISOString()
          const revoked = await store.revokeKey(agentID, keyID, at)
          if (revoked && revoked.revokedAt === at)
            await recordConfig("config.key.revoked", actor.id, revoked.id, null, Hash.sha256(revoked))
          return revoked
        }),
      authenticate: async (token) => {
        if (!token.startsWith("xak_")) return undefined
        const found = await store.keyByHash(Tokens.digest(token))
        if (!found || !(await liveKey(found))) return undefined
        await store.touchKey(found.id, new Date().toISOString())
        return { keyID: found.id, agentID: found.agentID, userID: found.runAs }
      },
      runAs: async (agentID, keyID) => {
        const found = (await store.listKeys(agentID)).find((key) => key.id === keyID)
        return found && (await liveKey(found)) ? found.runAs : undefined
      },
    },
  }

  /** Why the key or trigger that started a run may no longer make tool calls for it. */
  async function runRefusal(run: Run.Info): Promise<string | undefined> {
    const origin = run.origin
    const keyID =
      origin?.kind === "agent_key" || origin?.kind === "a2a" || origin?.kind === "mcp" ? origin.keyID : undefined
    if (keyID !== undefined) {
      const key = await store.getKey(keyID)
      const expired = !!key?.expiresAt && Date.parse(key.expiresAt) <= Date.now()
      if (!key || key.revokedAt !== null || expired) return "The API key that started this run is no longer valid."
      if (run.principalID) {
        if (deps.principalActive && !(await deps.principalActive(run.principalID)))
          return "The API key that started this run is no longer valid."
      } else if (await authorizeRunAs(key.createdBy, key.runAs))
        return "The API key that started this run is no longer valid."
    }
    if (run.triggerID !== undefined) {
      const trigger = await store.get(run.triggerID)
      if (!trigger || trigger.runAs !== run.userID || (await triggerRunAsError(trigger)))
        return "The trigger that started this run no longer has the authority to."
    }
    return undefined
  }

  /**
   * What is left of a shut down agent's automation. Keys and bindings are revoked. A schedule moves to `successorID`
   * when the person shutting down may run it as its user; every other trigger is switched off.
   */
  async function offboard(agentID: string, successorID: string | undefined, actorID: string | null) {
    const at = new Date().toISOString()
    const bindings = await store.listBindings(agentID)
    for (const trigger of await store.list(agentID)) {
      const current = await store.record(trigger.id)
      if (!current) continue
      const previous = current.value.trigger
      const moves =
        successorID !== undefined &&
        actorID !== null &&
        previous.kind === "cron" &&
        previous.enabled &&
        previous.session?.mode !== "continue" &&
        !bindings.some((binding) => binding.caller.kind !== "agent_key" && binding.caller.triggerID === previous.id) &&
        !(await authorizeRunAs(actorID, previous.runAs))
      if (!moves && !previous.enabled) continue
      const next: Trigger.Info = moves
        ? { ...previous, agentID: successorID, runAsBy: actorID, updatedAt: at }
        : { ...previous, enabled: false, updatedAt: at }
      const entry = await store.update(
        { ...current.value, trigger: next, nextRunAt: moves ? current.value.nextRunAt : null },
        current.revision,
      )
      if (moves) await workspaces.place("trigger", next.id, workspaces.workspaceOf("agent", successorID))
      await recordConfig("config.trigger.updated", actorID, next.id, entry.revision, Hash.sha256(next))
    }
    for (const key of await store.listKeys(agentID)) {
      if (key.revokedAt !== null) continue
      const revoked = await store.revokeKey(agentID, key.id, at)
      if (revoked) await recordConfig("config.key.revoked", actorID, revoked.id, null, Hash.sha256(revoked))
    }
    for (const binding of bindings) {
      if (binding.revokedAt !== null) continue
      const revoked = await store.revokeBinding(agentID, binding.id, at)
      if (revoked)
        await recordConfig("config.binding.revoked", actorID, revoked.id, revoked.version, Hash.sha256(revoked))
    }
  }

  return {
    api,
    offboard,
    runRefusal,
    constrain: integrations.constrain,
    assertRepeatable: integrations.assertRepeatable,
    removeForAgent: (agentID: string) => store.removeForAgent(agentID),
  }
}

type ContinuedSession = Extract<NonNullable<Trigger.Info["session"]>, { mode: "continue" }>

function continued(trigger: Trigger.Info): ContinuedSession | undefined {
  return trigger.session?.mode === "continue" ? trigger.session : undefined
}

/** A queueing firing that lost the race to start the session's next run joins the winner on a second try. */
function retryQueued<T>(session: ContinuedSession | undefined, attempt: () => Promise<T>): Promise<T> {
  return attempt().catch((cause: unknown) => {
    if (session?.whenBusy === "queue" && cause instanceof Engine.BusyError) return attempt()
    throw cause
  })
}

/** Which run took a delivery and how it stands, with none of its content. */
function receipt(run: Run.Info): Run.Info {
  const { id, agentID, agent, model, sessionID, status, createdAt, finishedAt } = run
  return {
    id,
    task: "",
    agentID,
    agent,
    model,
    parentRunID: null,
    sessionID,
    status,
    createdAt,
    finishedAt,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: TokenUsage.empty(),
  }
}
