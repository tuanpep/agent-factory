export * as AgentReleases from "./agent-releases"

import { AgentRelease } from "@xone/contracts/agent-release"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { AgentTest } from "@xone/contracts/agent-test"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Release as ReleaseContract } from "@xone/contracts/release"
import type { Settings } from "@xone/contracts/settings"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import type { Definitions } from "./domains/definitions"
import { conflictFields, zodErrors, type WebhookFact } from "./domains/shared"
import { Hash } from "./hash"
import { ReleaseApproval } from "./release-approval"
import { ReleaseGate } from "./release-gate"
import type { ReleaseRule } from "./release-rule"
import { Revision } from "./revision"
import type { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError
type Conflict<T> = Builder.Conflict<T>
type PublishedAgent = Builder.PublishedAgent
type PromotedAgent = Builder.PromotedAgent

/** Everything publishing, label movements and release policy need from the Builder. */
export interface Input {
  store: Pick<
    AgentStore.Store,
    | "publish"
    | "promote"
    | "version"
    | "versions"
    | "labels"
    | "routing"
    | "releasePolicy"
    | "saveReleasePolicy"
    | "releaseReport"
    | "releaseReports"
    | "saveReleaseReport"
    | "releaseHistory"
    | "decideVersion"
  >
  releaseRule: ReleaseRule.Service
  /** The loaded agents, which a reload replaces in place. Versions, labels and routing weights are written here. */
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  settings: () => Settings.Info
  workspaces: Pick<Workspaces.Service, "workspaceOf">
  requireAgentMaintainer: (agentID: string, actor: Auth.Actor) => void
  requireAgentRead: (agentID: string, actor: Auth.Actor) => void
  /** Whether this version is from before the agent was shared, and not this person's to see. */
  sealed?: (agentID: string, version: number, actor: Auth.Actor) => boolean
  agentRecords: { published(agentID: string): Promise<unknown> }
  versionRecordOfAgent: (agentID: string, version: number) => AgentStore.VersionRecord | undefined
  latestVersionOfAgent: (agentID: string) => AgentStore.VersionRecord | undefined
  refreshConnections: () => Promise<unknown>
  foreignReferences: (spec: AgentSpecContract.Info, workspaceID: string) => FieldError[]
  compile: (spec: AgentSpecContract.Info) => object | { errors: FieldError[] }
  freeze: (
    spec: AgentSpecContract.Info,
    actor?: Auth.Actor,
  ) => { release: Pick<ReleaseContract.Info, "digest" | "manifest"> } | { errors: FieldError[] }
  dependentFailure: (
    targetID: string,
    candidate: AgentSpecContract.Info,
    labels: readonly string[],
  ) => string | undefined
  draftConflict: (cause: unknown, agentID: string) => Promise<{ conflict: Conflict<AgentSpecContract.Draft> }>
  listCases: (agentID: string) => Promise<AgentTest.Case[]>
  /** One run of a saved case on a published version, after the test runs queued before it. */
  runQueued: (
    agentID: string,
    input: { caseID: string; candidate: { agent: { version: number } }; model?: AgentTest.Model },
  ) => Promise<AgentTest.Run | { errors: FieldError[] } | undefined>
  emitWebhook: (fact: WebhookFact) => Promise<void>
  /** Recompiles every agent. */
  refresh: () => void
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
}

export function create(deps: Input) {
  const { workspaces, compile, serialize, refresh, emitWebhook, recordConfig, releaseRule } = deps
  const { requireAgentMaintainer, requireAgentRead, versionRecordOfAgent, latestVersionOfAgent } = deps
  /** Maintainers and admins read an agent, except a personal one, which only its owner reads here. */
  const requireRead = (agentID: string, actor: Auth.Actor) => {
    if (Access.hiddenFrom(deps.definitions.personalOwners.get(agentID), actor.id))
      throw new Access.ForbiddenError("No agent with that ID")
    Access.requireAgentRead(agentMaintainers.get(agentID) ?? [], actor)
  }
  const { refreshConnections, foreignReferences, freeze, dependentFailure, draftConflict } = deps
  const { specs, specRevisions, agentMaintainers, agentVersionRecords, agentLabels, agentRouting } = deps.definitions

  const releases: Builder.Info["agentReleases"] = {
    policy: async (agentID, actor) => {
      if (!specs.has(agentID)) return undefined
      if (actor) requireAgentRead(agentID, actor)
      return { policy: (await deps.store.releasePolicy(agentID)) ?? null }
    },
    setPolicy: (agentID, policy, actor) => serialize(() => setReleasePolicy(agentID, policy, actor)),
    compare: compareReleases,
    reports: async (agentID, actor) => {
      if (!specs.has(agentID)) return undefined
      if (actor) requireAgentRead(agentID, actor)
      return deps.store.releaseReports(agentID)
    },
    history: async (agentID, actor) => {
      if (!specs.has(agentID)) return undefined
      if (actor) requireAgentRead(agentID, actor)
      return deps.store.releaseHistory(agentID)
    },
  }

  const agents: Pick<Builder.Info["agents"], "release" | "publish" | "promote" | "versions" | "version" | "diff"> = {
    release: (id, version) => structuredClone(versionRecordOfAgent(id, version)?.release),
    publish: (id, input, actor) => serialize(() => publishAgent(id, input, actor)),
    promote: (id, label, input, actor) => serialize(() => promoteAgent(id, label, input, actor)),
    versions: async (id, actor) => {
      if (!specs.has(id)) {
        if (actor && !Access.isAdmin(actor)) return undefined
        const stored = await deps.store.versions(id)
        return stored.length ? stored.map(agentVersionSummary) : undefined
      }
      if (actor) requireRead(id, actor)
      return (agentVersionRecords.get(id) ?? (await deps.store.versions(id)))
        .filter((record) => !actor || !deps.sealed?.(id, record.version, actor))
        .map(agentVersionSummary)
    },
    version: async (id, version, actor) => {
      if (!specs.has(id) && actor && !Access.isAdmin(actor)) return undefined
      if (specs.has(id) && actor) requireRead(id, actor)
      if (actor && deps.sealed?.(id, version, actor)) return undefined
      const record =
        agentVersionRecords.get(id)?.find((entry) => entry.version === version) ??
        (await deps.store.version(id, version))
      return record && agentVersion(record)
    },
    diff: async (id, from, to, actor) => {
      if (!specs.has(id)) return undefined
      if (actor) requireRead(id, actor)
      if (actor && [from, to].some((version) => deps.sealed?.(id, version, actor))) return undefined
      const [before, after] = await Promise.all([deps.store.version(id, from), deps.store.version(id, to)])
      if (!before || !after) return undefined
      return Revision.diffAgent(before.spec, after.spec)
    },
  }

  function autoPromote() {
    return deps.settings().registry.autoPromote !== false
  }

  function publishLabels(): string[] {
    return autoPromote() ? ["latest", "production"] : ["latest"]
  }

  async function reloadAgentReleases(id: string) {
    const [versions, labels, routing] = await Promise.all([
      deps.store.versions(id),
      deps.store.labels(id),
      deps.store.routing(id),
    ])
    agentVersionRecords.set(id, versions)
    agentLabels.set(id, labels)
    agentRouting.set(id, routing)
  }

  async function publishVersionFor(
    spec: AgentSpecContract.Info,
    meta: {
      changelog: string | null
      author: string
      expectedRevision?: number
      promote: boolean
      release: Pick<ReleaseContract.Info, "digest" | "manifest">
      /** Who built the version, and its approval when publishing is the decision. Unset: the draft's editors. */
      governance?: ReleaseApproval.Governance
      /** Who asked for the publish. Unset for the platform itself. */
      actor?: Auth.Actor
    },
  ): Promise<{ ok: true; record: AgentStore.VersionRecord } | { ok: false; cause: unknown }> {
    const built =
      meta.governance ??
      (await releaseRule.contributorsOfDraft(spec.id, meta.expectedRevision ?? specRevisions.get(spec.id), meta.author))
    const governance = meta.actor && releaseRule.builder(meta.actor) ? { ...built, secondPerson: true } : built
    // Publishing is not an approval: under enforcement, and for anything a builder publishes, a second person decides
    // before a shared agent's version is live.
    const wanted =
      meta.promote && (!releaseRule.needsApproval(spec.id, governance) || ReleaseApproval.approved(governance))
    let record: AgentStore.VersionRecord
    try {
      record = await deps.store.publish(spec.id, {
        author: meta.author,
        changelog: meta.changelog,
        release: meta.release,
        governance,
        ...(meta.expectedRevision === undefined ? {} : { expectedRevision: meta.expectedRevision }),
      })
    } catch (cause) {
      return { ok: false, cause }
    }
    const versions = [...(agentVersionRecords.get(spec.id) ?? []), record].toSorted(
      (left, right) => left.version - right.version,
    )
    agentVersionRecords.set(spec.id, versions)
    const previousProduction = agentLabels.get(spec.id)?.production
    const labels = { ...(agentLabels.get(spec.id) ?? {}), latest: record.version }
    agentLabels.set(spec.id, labels)
    // A guarded `production` moves only through `promoteAgent`, on evidence.
    const policy = wanted ? await deps.store.releasePolicy(spec.id) : undefined
    const promote =
      wanted && !(policy && ReleaseGate.guards(policy, "production", agentRouting.get(spec.id)?.production ?? 0))
    if (promote) {
      try {
        const target = await deps.store.promote(spec.id, "production", record.version, { actor: meta.author })
        agentLabels.set(spec.id, { ...labels, [target.label]: target.version })
      } catch (cause) {
        return { ok: false, cause }
      }
    }
    await emitWebhook({
      event: "agent.published",
      action: "published",
      itemID: spec.id,
      kind: "agent",
      name: spec.name,
      version: record.version,
      label: "latest",
      hash: record.hash,
      actor: meta.author,
    })
    // A looser risk tier waits for a release, which an unapproved version is not.
    if (releaseRule.runnable(spec.id, record.version)) await deps.agentRecords.published(spec.id)
    if (promote && previousProduction !== record.version) {
      const action =
        previousProduction !== undefined && record.version < previousProduction ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `agent.${action}`,
        action,
        itemID: spec.id,
        kind: "agent",
        name: spec.name,
        version: record.version,
        label: "production",
        hash: record.hash,
        actor: meta.author,
        ...(previousProduction === undefined ? {} : { from: previousProduction }),
      })
    }
    return { ok: true, record }
  }

  async function publishAgent(
    id: string,
    input: AgentSpecContract.PublishInput,
    actor?: Auth.Actor,
  ): Promise<PublishedAgent | undefined> {
    await refreshConnections()
    const spec = specs.get(id)
    if (!spec) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const foreign = foreignReferences(spec, workspaces.workspaceOf("agent", id))
    if (foreign.length) return { errors: foreign }
    const result = compile(spec)
    if ("errors" in result) return result
    const frozen = freeze(spec, actor)
    if ("errors" in frozen) return frozen
    const latest = latestVersionOfAgent(id)
    if (latest && latest.hash === Hash.agent(spec) && latest.release?.digest === frozen.release.digest) {
      // The definition did not change, but a looser tier still waits for this release.
      if (releaseRule.runnable(spec.id, latest.version)) await deps.agentRecords.published(spec.id)
      return { version: agentVersion(latest) }
    }
    const failed = dependentFailure(id, spec, publishLabels())
    if (failed) return { errors: [{ path: ["mode"], message: `'${failed}' uses this agent as a subagent` }] }
    const published = await publishVersionFor(spec, {
      changelog: input.changelog ?? null,
      author: actor?.id ?? "system",
      ...(actor ? { actor } : {}),
      expectedRevision: input.expectedDraftRevision ?? specRevisions.get(id),
      promote: autoPromote(),
      release: frozen.release,
    })
    if (!published.ok) return draftConflict(published.cause, id)
    refresh()
    await recordConfig("config.agent.published", actor?.id ?? null, id, published.record.version, published.record.hash)
    return { version: agentVersion(published.record) }
  }

  async function promoteAgent(
    id: string,
    label: string,
    input: AgentSpecContract.PromoteInput,
    actor?: Auth.Actor,
  ): Promise<PromotedAgent | undefined> {
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    if (!/^[a-z0-9][a-z0-9-]*$/.test(label) || label.length > 40)
      return { errors: [{ path: ["label"], message: "Use lowercase letters, digits and -" }] }
    if (input.weight !== undefined && (!Number.isInteger(input.weight) || input.weight < 0))
      return { errors: [{ path: ["weight"], message: "Use a whole-number routing weight of 0 or more" }] }
    const policy = await deps.store.releasePolicy(id)
    // The binding and versions as stored now: another process may have moved them.
    if (policy) {
      await reloadAgentReleases(id)
      refresh()
    }
    const target = versionRecordOfAgent(id, input.version)
    if (!target)
      return {
        errors: [
          { path: ["version"], message: `Agent '${specs.get(id)!.name}' has no published version ${input.version}` },
        ],
      }
    const routes = (input.weight ?? agentRouting.get(id)?.[label] ?? 0) > 0
    const blocked =
      label === "production" || routes
        ? (releaseRule.refusal(id, versionTarget(target)) ??
          (actor ? releaseRule.ownWorkRefusal(id, target.version, actor) : undefined))
        : undefined
    if (blocked) return { errors: [{ path: ["version"], message: blocked }] }
    const current = agentLabels.get(id)?.[label]
    const gate = await releaseGate(id, label, input, target, policy, actor)
    if ("errors" in gate || "conflict" in gate) return gate
    if (current !== input.version) {
      const failed = dependentFailure(id, target.spec, [label])
      if (failed) return { errors: [{ path: ["version"], message: `'${failed}' uses this agent as a subagent` }] }
    }
    let promoted: AgentSpecContract.LabelTarget
    try {
      promoted = await deps.store.promote(id, label, input.version, {
        ...(input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
        ...(input.weight === undefined ? {} : { weight: input.weight }),
        ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }),
        ...gate.write,
      })
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) {
        if (cause instanceof Error) return { errors: [{ path: ["version"], message: cause.message }] }
        throw cause
      }
      await reloadAgentReleases(id)
      refresh()
      const currentTarget = (cause.current as { value: AgentSpecContract.LabelTarget } | undefined)?.value
      return {
        conflict: {
          fields: conflictFields("The label changed in storage; reload and retry."),
          current: currentTarget,
        },
      }
    }
    agentLabels.set(id, { ...(agentLabels.get(id) ?? {}), [promoted.label]: promoted.version })
    if (input.weight !== undefined) {
      const routing = { ...(agentRouting.get(id) ?? {}) }
      if (input.weight === 0) delete routing[promoted.label]
      else routing[promoted.label] = input.weight
      agentRouting.set(id, routing)
    }
    refresh()
    await recordConfig("config.agent.promoted", actor?.id ?? null, id, input.version, target.hash)
    if (current !== input.version) {
      const action = current !== undefined && input.version < current ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `agent.${action}`,
        action,
        itemID: id,
        kind: "agent",
        name: specs.get(id)!.name,
        version: input.version,
        label,
        hash: target.hash,
        actor: actor?.id ?? "system",
        ...(current === undefined ? {} : { from: current }),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      })
    }
    return promoted
  }

  /**
   * Approves or rejects one published version from the approval queue. This is how a direct publish, and a version
   * published before approvals existed, is decided.
   */
  async function decideVersion(
    id: string,
    version: number,
    action: "approve" | "reject",
    note: string | null,
    actor: Auth.Actor,
  ): Promise<{ errors: FieldError[] } | undefined | Record<string, never>> {
    Access.requireDecide(actor)
    if (!specs.has(id)) return undefined
    await reloadAgentReleases(id)
    const record = versionRecordOfAgent(id, version)
    if (!record) return undefined
    const reject = (message: string) => ({ errors: [{ path: ["version"], message }] })
    if (!record.release) return reject(`Version ${version} must be published again before it can be approved`)
    if (ReleaseApproval.approved(record.governance)) return reject(`Version ${version} is already approved`)
    const contributors = releaseRule.contributorsOf(record)
    const decision = {
      by: actor.id,
      byName: actor.name,
      at: new Date().toISOString(),
      note,
      source: "queue" as const,
    }
    const {
      approval: _approval,
      rejection: _rejection,
      ...held
    } = record.governance ?? {
      contributors,
      incomplete: true,
    }
    if (action === "approve") {
      // A version from before approvals existed is confirmed by an admin.
      if (!record.governance) Access.requireAdmin(actor)
      if (contributors.includes(actor.id)) {
        await recordConfig("config.agent.approval_refused", actor.id, id, version, record.hash, contributors)
        throw new Access.ForbiddenError(ReleaseApproval.CONTRIBUTOR_REFUSAL)
      }
    }
    const saved = await deps.store.decideVersion(id, version, {
      ...held,
      ...(action === "approve" ? { approval: decision } : { rejection: decision }),
    })
    if (!saved) return reject(`Version ${version} is already approved`)
    await reloadAgentReleases(id)
    refresh()
    await recordConfig(
      action === "approve" ? "config.agent.approved" : "config.agent.rejected",
      actor.id,
      id,
      version,
      record.hash,
      contributors,
    )
    if (action === "reject") return {}
    await deps.agentRecords.published(id)
    // Approving a newer publish releases it, as approving a change request does. Confirming moves nothing.
    const production = agentLabels.get(id)?.production
    if (!record.governance || !autoPromote() || (production ?? 0) >= version) return {}
    const policy = await deps.store.releasePolicy(id)
    if (policy && ReleaseGate.guards(policy, "production", agentRouting.get(id)?.production ?? 0)) return {}
    if (dependentFailure(id, record.spec, ["production"])) return {}
    const promoted = await deps.store.promote(id, "production", version, { actor: actor.id })
    agentLabels.set(id, { ...(agentLabels.get(id) ?? {}), [promoted.label]: promoted.version })
    refresh()
    await emitWebhook({
      event: "agent.promoted",
      action: "promoted",
      itemID: id,
      kind: "agent",
      name: specs.get(id)!.name,
      version,
      label: "production",
      hash: record.hash,
      actor: actor.id,
      ...(production === undefined ? {} : { from: production }),
    })
    return {}
  }

  const versionTarget = (record: AgentStore.VersionRecord) => ({
    kind: "version" as const,
    version: record.version,
    hash: record.hash,
  })

  /**
   * What `promoteAgent` rechecks just before it writes: the actor, the label's current target, the candidate's digest
   * and the evidence. Without a policy only a named report is checked, and nothing else changes. Answers what the
   * write must still hold and record.
   */
  async function releaseGate(
    id: string,
    label: string,
    input: AgentSpecContract.PromoteInput,
    target: AgentStore.VersionRecord,
    policy: AgentRelease.Policy | undefined,
    actor?: Auth.Actor,
  ): Promise<
    | { write: AgentStore.PromoteOptions }
    | { errors: FieldError[] }
    | { conflict: Conflict<AgentSpecContract.LabelTarget> }
  > {
    const current = agentLabels.get(id)?.[label]
    const moved = (await deps.store.releaseHistory(id)).filter((entry) => entry.label === label)
    const last = moved.at(-1)
    const before = agentRouting.get(id)?.[label] ?? 0
    const weight = input.weight ?? before
    const startsRouting = weight > 0 && before === 0
    // Putting back what the last promotion replaced needs no new evidence. Undoing that again does.
    const restores =
      input.reportID === undefined &&
      !startsRouting &&
      current !== input.version &&
      !!last &&
      !last.restored &&
      last.version === current &&
      last.previousVersion === input.version
    const reject = (path: string, message: string) => ({ errors: [{ path: [path], message }] })
    const write = {
      ...(actor ? { actor: actor.id } : {}),
      ...(restores ? { restored: true } : {}),
    }
    const guarded = policy && ReleaseGate.guards(policy, label, weight) ? policy : undefined
    if (policy?.labels.includes("production") && label === "latest" && weight > 0)
      return reject("weight", "A release policy guards production, so 'latest' cannot take routed traffic")
    if (guarded) {
      if (!actor) throw new Access.ForbiddenError("A release policy guards this label; sign in to move it")
      if (guarded.reviewers.length && !guarded.reviewers.includes(actor.id as Auth.User["id"]))
        throw new Access.ForbiddenError("Only a reviewer named in the release policy may move this label")
    }
    // A guarded movement is another version, or a label that starts to take new sessions.
    const moves = !!guarded && (current !== input.version || startsRouting)
    if (moves && !restores && input.reportID === undefined)
      return reject("reportID", "A release policy guards this label: compare the releases and name the report")
    if (input.reportID !== undefined) {
      const report = await deps.store.releaseReport(id, input.reportID)
      if (!report || report.label !== label) return reject("reportID", `No report for label '${label}' has that ID`)
      if (report.candidate.version !== input.version || report.candidate.digest !== target.release?.digest)
        return reject("reportID", "The report compared another candidate")
      if (guarded) {
        if (report.compiler !== ReleaseContract.COMPILER || report.policyHash !== Hash.sha256(guarded))
          return reject("reportID", "The release policy or compiler changed since the report; compare again")
        if (!ReleaseGate.sameCases(report, await deps.listCases(id)))
          return reject("reportID", "The test cases or their datasets changed since the report; compare again")
        if ((report.baseline?.version ?? undefined) !== current || report.revision !== moved.length)
          return {
            conflict: {
              fields: conflictFields("The label moved since the report; compare again."),
              current: current === undefined ? undefined : { label, version: current },
            },
          }
        if (report.blockers.length)
          return { errors: report.blockers.map((message) => ({ path: ["reportID"], message })) }
      }
    }
    return {
      write: {
        ...write,
        ...(input.reportID === undefined ? {} : { reportID: input.reportID }),
        // The checks above hold for this target only, so the write refuses any other.
        ...(guarded ? { expectedVersion: current ?? null, expectedRevision: moved.length } : {}),
      },
    }
  }

  async function setReleasePolicy(
    id: string,
    input: AgentRelease.Policy | undefined,
    actor?: Auth.Actor,
  ): Promise<AgentRelease.PolicyInfo | { errors: FieldError[] } | undefined> {
    if (!specs.has(id)) return undefined
    if (actor && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("Only an admin may change an agent's release policy")
    const parsed = input === undefined ? undefined : AgentRelease.Policy.safeParse(input)
    if (parsed && !parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const policy = parsed?.data
    if (policy) {
      const saved = new Set<string>((await deps.listCases(id)).map((testCase) => testCase.id))
      const errors = policy.mandatoryCases.flatMap((caseID, index) =>
        saved.has(caseID) ? [] : [{ path: ["mandatoryCases", index], message: `No test case '${caseID}'` }],
      )
      if (errors.length) return { errors }
    }
    await deps.store.saveReleasePolicy(id, policy)
    await recordConfig("config.agent.updated", actor?.id ?? null, id, null, Hash.sha256(policy ?? null))
    return { policy: policy ?? null }
  }

  async function compareReleases(
    id: string,
    input: AgentRelease.CompareInput,
    actor?: Auth.Actor,
  ): Promise<AgentRelease.Report | { errors: FieldError[] } | undefined> {
    if (!specs.has(id)) return undefined
    if (actor) requireAgentMaintainer(id, actor)
    const parsed = AgentRelease.CompareInput.safeParse(input)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const { version, label, model } = parsed.data
    // One moment's binding, policy and cases; the runs themselves do not hold the config lock.
    const facts = await serialize(async () => {
      await reloadAgentReleases(id)
      refresh()
      const [policy, cases, history] = await Promise.all([
        deps.store.releasePolicy(id),
        deps.listCases(id),
        deps.store.releaseHistory(id),
      ])
      const current = agentLabels.get(id)?.[label]
      return {
        policy,
        cases,
        revision: history.filter((entry) => entry.label === label).length,
        baseline: current === undefined ? undefined : versionRecordOfAgent(id, current),
        candidate: versionRecordOfAgent(id, version),
      }
    })
    const { policy, cases, baseline, candidate } = facts
    const reject = (path: string, message: string) => ({ errors: [{ path: [path], message }] })
    if (!candidate) return reject("version", `The agent has no published version ${version}`)
    if (!candidate.release)
      return reject("version", `Version ${version} was published without a release manifest; publish again`)

    const critical = new Set<string>(policy?.mandatoryCases)
    const compared: AgentRelease.CaseComparison[] = []
    // One at a time: test runs share a queue.
    for (const testCase of cases) {
      const sides: { side: AgentRelease.Side; fixtures?: AgentTest.Run["fixtureRevision"] }[] = []
      for (const record of baseline ? [baseline, candidate] : [candidate]) {
        const run = await deps.runQueued(id, {
          caseID: testCase.id,
          candidate: { agent: { version: record.version } },
          model,
        })
        if (!run || "errors" in run) return reject("cases", `Case '${testCase.name}' changed while comparing; retry`)
        if (run.identity && run.identity.caseHash !== ReleaseGate.caseHash(testCase))
          return reject("cases", `Case '${testCase.name}' changed while comparing; retry`)
        sides.push({ side: ReleaseGate.side(run), fixtures: run.fixtureRevision })
      }
      const after = sides.at(-1)!
      compared.push({
        ...ReleaseGate.compareCase({
          testCase,
          critical: critical.has(testCase.id),
          hasBaseline: !!baseline,
          ...(baseline ? { baseline: sides[0]!.side } : {}),
          candidate: after.side,
        }),
        ...(after.fixtures ? { fixtureRevision: after.fixtures } : {}),
      })
    }
    const saved = new Set<string>(cases.map((testCase) => testCase.id))
    compared.push(...[...critical].filter((caseID) => !saved.has(caseID)).map(ReleaseGate.absentCase))
    const target = (record: AgentStore.VersionRecord) => ({
      version: record.version,
      ...(record.release ? { digest: record.release.digest } : {}),
    })
    const report = AgentRelease.Report.parse({
      id: Id.create("releaseReport"),
      agentID: id,
      label,
      baseline: baseline ? target(baseline) : null,
      candidate: target(candidate),
      revision: facts.revision,
      model,
      compiler: ReleaseContract.COMPILER,
      policy: policy ?? null,
      policyHash: policy ? Hash.sha256(policy) : null,
      cases: compared,
      summary: ReleaseGate.summarize(compared),
      blockers: [
        ...ReleaseGate.blockers(policy ?? null, compared, !!baseline),
        ...(policy?.model && policy.model !== model
          ? [`The policy requires evidence from the ${policy.model} model`]
          : []),
      ],
      createdBy: actor?.id ?? "system",
      createdAt: new Date().toISOString(),
    })
    await deps.store.saveReleaseReport(report)
    return report
  }

  function releaseSummary(release: ReleaseContract.Info | undefined): ReleaseContract.Summary | null {
    if (!release) return null
    return { digest: release.digest, compiler: release.manifest.compiler, revision: release.revision }
  }

  function agentVersionSummary(record: AgentStore.VersionRecord): AgentSpecContract.VersionSummary {
    return {
      agentID: record.agentID,
      version: record.version,
      hash: record.hash,
      changelog: record.changelog,
      author: record.author,
      createdAt: record.createdAt,
      release: releaseSummary(record.release),
      ...(releaseRule.runnable(record.agentID, record.version) ? {} : { awaitingApproval: true as const }),
    }
  }

  function agentVersion(record: AgentStore.VersionRecord): AgentSpecContract.Version {
    return { ...agentVersionSummary(record), spec: structuredClone(record.spec) }
  }

  return {
    releases,
    agents,
    autoPromote,
    publishLabels,
    publishVersionFor,
    reloadAgentReleases,
    decideVersion: (
      id: string,
      version: number,
      action: "approve" | "reject",
      note: string | null,
      actor: Auth.Actor,
    ) => serialize(() => decideVersion(id, version, action, note, actor)),
  }
}
