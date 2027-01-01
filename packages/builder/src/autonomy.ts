export * as Autonomy from "./autonomy"

import type { Tool } from "@xone/agent/tool"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Autonomy as Contract } from "@xone/contracts/autonomy"
import { Id } from "@xone/contracts/id"
import type { Permission } from "@xone/contracts/permission"
import type { RunFact } from "@xone/contracts/run-fact"
import { Settings } from "@xone/contracts/settings"

import { Access } from "./access"
import type { AutonomyStore } from "./autonomy-store"
import { Governance } from "./governance"
import { Hash } from "./hash"
import type { RunFactStore } from "./run-fact-store"

const FACT_LIMIT = 10_000
const DAY = 24 * 60 * 60 * 1000

type FieldError = { path: (string | number)[]; message: string }

export interface Input {
  store: AutonomyStore.Store
  facts: Pick<RunFactStore.Store, "list">
  settings: () => Settings.Info
  record: (agentID: string) => AgentRecord.Info | undefined
  /** The agent as compiled before the tier is applied. */
  compiled: (agentID: string) => { tools: Tool.Info[]; permission: Permission.Ruleset } | undefined
  /** Moves the record out of probation. */
  graduate: (agentID: string, actor: Auth.Actor) => Promise<AgentRecord.Info | { errors: FieldError[] } | undefined>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
  /** Recompiles agents after a grant changed. */
  refresh: () => void
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

export async function create(deps: Input) {
  let state = await deps.store.load()
  const load = async () => {
    state = await deps.store.load()
  }
  const rules = () => Settings.EarnedAutonomy.parse(deps.settings().governance.autonomy ?? {})
  const since = () => new Date(Date.now() - rules().windowDays * DAY).toISOString()

  const pending = (agentID: string) => state.probations.some((row) => row.agentID === agentID && !row.passedAt)
  const active = (agentID: string) => state.grants.filter((grant) => grant.agentID === agentID && !grant.revokedAt)
  const reversalsOf = (agentID: string, tool?: string, from = since()) =>
    state.reversals.filter(
      (item) => item.agentID === agentID && (tool === undefined || item.tool === tool) && item.at >= from,
    )

  /**
   * Which tools of an agent an approver let run unasked. Nothing while the feature is off, or while the agent is on
   * probation, stopped or personal. Governance applies it only to a reversible write in tier 2.
   */
  function earned(agentID: string) {
    const record = deps.record(agentID)
    if (!rules().enabled || record?.state !== "active" || record.scope === "personal") return undefined
    const grants = active(agentID)
    return (tool: Pick<Tool.Info, "name" | "pin">) =>
      grants.some((grant) => grant.tool === tool.name && grant.toolboxID === (tool.pin?.toolboxID ?? null))
  }

  /** Finished runs of the window, test runs left out. */
  async function history(agentID: string): Promise<RunFact.Info[]> {
    const facts = await deps.facts.list({ agentID, from: since() }, FACT_LIMIT)
    return facts.filter((fact) => fact.workClass !== "test")
  }

  async function status(agentID: string): Promise<Contract.Status | undefined> {
    const record = deps.record(agentID)
    if (!record) return undefined
    const { enabled, minApprovals, minRuns, maxReversals, windowDays } = rules()
    const facts = await history(agentID)
    const completed = facts.filter((fact) => fact.status === "completed").length
    const reversed = reversalsOf(agentID).length
    const compiled = deps.compiled(agentID)
    const writes = (compiled?.tools ?? []).filter((tool) => Governance.riskOf(tool) !== "read")
    const actions = writes.map((tool): Contract.Action => {
      const risk = Governance.riskOf(tool) === "destructive" ? "destructive" : "write"
      const grants = state.grants.filter((grant) => grant.agentID === agentID && grant.tool === tool.name)
      // History from before a right was taken back does not earn it again.
      const restart = grants.reduce(
        (latest, grant) => ((grant.revokedAt ?? "") > latest ? grant.revokedAt! : latest),
        "",
      )
      const approved = facts.reduce(
        (sum, fact) =>
          sum +
          fact.actions.filter(
            (action) =>
              action.tool === tool.name &&
              action.approval === "allowed" &&
              action.outcome === "ok" &&
              action.time > restart,
          ).length,
        0,
      )
      const reversals = reversalsOf(agentID, tool.name).length
      const rule = compiled!.permission[tool.name] ?? compiled!.permission["*"]
      const blocked: [Contract.Blocker, boolean][] = [
        ["disabled", !enabled],
        ["not_enforced", deps.settings().governance.mode !== "enforce"],
        ["personal", record.scope === "personal"],
        ["probation", record.state === "probation"],
        ["inactive", record.state !== "active" && record.state !== "probation"],
        ["tier", record.liveTier !== "assisted"],
        ["destructive", risk === "destructive"],
        // A policy somebody wrote still asks or refuses: a grant only lifts the launch write rule.
        ["policy", typeof rule === "string" && rule !== "allow"],
        ["history", approved < minApprovals],
        ["reversals", reversals > maxReversals],
      ]
      return {
        tool: tool.name,
        risk,
        approved,
        reversals,
        blockers: blocked.flatMap(([blocker, holds]) => (holds ? [blocker] : [])),
        grant: grants.find((grant) => !grant.revokedAt) ?? null,
      }
    })
    return {
      agentID,
      enabled,
      state: record.state,
      thresholds: { minApprovals, minRuns, maxReversals, windowDays },
      probation: {
        runs: completed,
        reversals: reversed,
        eligible: record.state === "probation" && completed >= minRuns && reversed <= maxReversals,
      },
      actions,
      grants: state.grants.filter((grant) => grant.agentID === agentID),
      reversals: state.reversals.filter((item) => item.agentID === agentID),
    }
  }

  const answersFor = (record: AgentRecord.Info, actor: Auth.Actor) =>
    actor.id === record.ownerID || actor.id === record.backupOwnerID

  /** Widening decisions take a second person: an admin who does not answer for the agent. */
  function requireApprover(record: AgentRecord.Info, actor: Auth.Actor) {
    Access.requireAdmin(actor)
    if (answersFor(record, actor))
      throw new Access.ForbiddenError("You answer for this agent, so another admin must decide")
  }

  const refused = (message: string) => ({ errors: [{ path: ["autonomy"], message }] })

  async function graduate(agentID: string, actor: Auth.Actor) {
    const record = deps.record(agentID)
    if (!record) return undefined
    requireApprover(record, actor)
    if (!rules().enabled) return refused("Earned autonomy is switched off")
    if (record.state !== "probation") return refused("This agent is not on probation")
    const found = await status(agentID)
    if (!found?.probation.eligible) return refused("There is not enough history to end probation")
    const saved = await deps.graduate(agentID, actor)
    if (saved && "agentID" in saved) {
      await deps.store.passProbation(agentID, actor.id, new Date().toISOString())
      await load()
      deps.refresh()
    }
    return saved
  }

  async function grant(agentID: string, input: Contract.GrantInput, actor: Auth.Actor) {
    const record = deps.record(agentID)
    if (!record) return undefined
    requireApprover(record, actor)
    const action = (await status(agentID))!.actions.find((item) => item.tool === input.tool)
    if (!action) return refused("The agent has no write with this name")
    if (action.grant) return refused("This action already runs unasked")
    if (action.blockers.length) return refused(`This action cannot earn the right yet: ${action.blockers.join(", ")}`)
    const tool = deps.compiled(agentID)!.tools.find((item) => item.name === input.tool)!
    const saved: Contract.Grant = {
      id: Id.create("autonomyGrant"),
      agentID,
      tool: input.tool,
      toolboxID: tool.pin?.toolboxID ?? null,
      grantedBy: actor.id,
      grantedAt: new Date().toISOString(),
      evidence: action.approved,
      revokedAt: null,
      revokedBy: null,
      revokedFor: null,
    }
    await deps.store.saveGrant(saved)
    await load()
    await deps.recordConfig(
      "config.agent.autonomy_granted",
      actor.id,
      agentID,
      null,
      Hash.sha256({ grantID: saved.id, tool: saved.tool, evidence: saved.evidence }),
    )
    deps.refresh()
    return saved
  }

  async function takeBack(found: Contract.Grant, by: string, reason: "reversals" | "person") {
    await deps.store.saveGrant({
      ...found,
      revokedAt: new Date().toISOString(),
      revokedBy: by,
      revokedFor: reason,
    })
    await load()
    await deps.recordConfig(
      reason === "reversals" ? "config.agent.autonomy_revoked_reversals" : "config.agent.autonomy_revoked",
      by,
      found.agentID,
      null,
      Hash.sha256({ grantID: found.id, tool: found.tool }),
    )
    deps.refresh()
  }

  /** Taking a right away needs no second person. */
  async function revoke(agentID: string, grantID: string, actor: Auth.Actor) {
    const record = deps.record(agentID)
    const found = active(agentID).find((item) => item.id === grantID)
    if (!record || !found) return false
    if (!answersFor(record, actor)) Access.requireAdmin(actor)
    await takeBack(found, actor.id, "person")
    return true
  }

  async function report(agentID: string, input: Contract.ReversalInput, actor: Auth.Actor) {
    const record = deps.record(agentID)
    if (!record) return undefined
    const [fact] = (await deps.facts.list({ agentID }, FACT_LIMIT)).filter((item) => item.runID === input.runID)
    const mayReport = Access.isAdmin(actor) || answersFor(record, actor) || (fact && fact.userID === actor.id)
    if (!mayReport) throw new Access.ForbiddenError("Only the person it ran for, the owner or an admin may report this")
    const done = fact?.actions.some(
      (action) => action.tool === input.tool && action.effect !== "read" && action.outcome === "ok",
    )
    if (!done) return refused("That run of this agent did not do this")
    const saved: Contract.Reversal = {
      id: Id.create("reversal"),
      agentID,
      tool: input.tool,
      runID: input.runID,
      reason: input.reason,
      by: actor.id,
      at: new Date().toISOString(),
    }
    if (!(await deps.store.addReversal(saved))) return refused("This was already reported")
    await load()
    await deps.recordConfig(
      "config.agent.action_reversed",
      actor.id,
      agentID,
      null,
      Hash.sha256({ reversalID: saved.id, tool: saved.tool, runID: saved.runID }),
    )
    const held = active(agentID).find((item) => item.tool === input.tool)
    if (held && reversalsOf(agentID, input.tool).length > rules().maxReversals)
      await takeBack(held, actor.id, "reversals")
    return saved
  }

  return {
    earned,
    reload: load,
    reversals: (agentID: string, from: string) => reversalsOf(agentID, undefined, from),
    /** Whether a newly published agent starts on probation, and the ones already on it. */
    probation: {
      enabled: () => rules().enabled,
      pending: (agentID: string) => rules().enabled && pending(agentID),
      start: async (agentID: string) => {
        await deps.store.startProbation({
          agentID,
          startedAt: new Date().toISOString(),
          passedAt: null,
          passedBy: null,
        })
        await load()
      },
      removed: async (agentID: string) => {
        await deps.store.removeAgent(agentID)
        await load()
      },
    },
    api: {
      status: async (agentID: string, actor: Auth.Actor) => {
        const record = deps.record(agentID)
        if (!record) return undefined
        if (!answersFor(record, actor)) Access.requireAdmin(actor)
        return status(agentID)
      },
      graduate: (agentID: string, actor: Auth.Actor) => deps.serialize(() => graduate(agentID, actor)),
      grant: (agentID: string, input: Contract.GrantInput, actor: Auth.Actor) =>
        deps.serialize(() => grant(agentID, input, actor)),
      revoke: (agentID: string, grantID: string, actor: Auth.Actor) =>
        deps.serialize(() => revoke(agentID, grantID, actor)),
      report: (agentID: string, input: Contract.ReversalInput, actor: Auth.Actor) =>
        deps.serialize(() => report(agentID, input, actor)),
    },
  }
}

export type Service = Awaited<ReturnType<typeof create>>
