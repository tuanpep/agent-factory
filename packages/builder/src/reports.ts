export * as Reports from "./reports"

import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Inputs } from "@xone/contracts/inputs"
import type { Settings } from "@xone/contracts/settings"
import { Spend } from "@xone/contracts/spend"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import { TokenUsage } from "@xone/contracts/token-usage"
import { Usage } from "@xone/contracts/usage"
import { Store } from "@xone/agent/store"

import { Access } from "./access"
import { AuditReport } from "./audit"
import type { AuditStore } from "./audit-store"
import type { Builder } from "./builder"
import type { IdentityStore } from "./identity-store"
import { RunAudit } from "./run-audit"
import type { Scores } from "./scores"
import type { Workspaces } from "./workspaces"

/** Everything the usage and audit reports need from the Builder. They only read. */
export interface Input {
  /** The Builder's redacting run store. */
  runs: Store.Store
  workspaces: Pick<Workspaces.Service, "enforced" | "mayAuditRun" | "visible" | "allTeams">
  /** Read for which team pays for each person. */
  settings: () => Settings.Info
  auditStore: AuditStore.Store
  identityEvents?: () => Promise<IdentityStore.StoredAuthEvent[]>
  spec: (agentID: string) => AgentSpecContract.Info | undefined
  versionRecordOfAgent: (
    agentID: string,
    version: number,
  ) => { spec: AgentSpecContract.Info; release?: ReleaseContract.Info } | undefined
  scoring: Pick<ReturnType<typeof Scores.create>, "scores" | "evaluations">
  toolboxName: (toolboxID: string) => string | undefined
  runSecretValues: Parameters<typeof RunAudit.read>[0]["secrets"]
}

export function create(deps: Input) {
  const { runs, workspaces } = deps
  const api: Pick<Builder.Info, "usage" | "auditRun" | "auditAuth" | "auditConfig"> = {
    usage: async (query, actor) => {
      const parsed = Usage.Query.parse(query ?? {})
      const { groupBy } = parsed
      const listed =
        !actor || Access.isAdmin(actor)
          ? await runs.list(10_000)
          : workspaces.enforced()
            ? (await runs.list(10_000)).filter((run) => workspaces.mayAuditRun(run, actor))
            : await runs.listByUser(actor.id)
      const visibleRuns = new Set(
        workspaces.visible(
          "run",
          listed.map((run) => run.id),
          actor ?? { id: "", email: "", name: "", role: "admin" },
          parsed.workspaceID,
        ),
      )
      const all = actor ? listed.filter((run) => visibleRuns.has(run.id) || !workspaces.enforced()) : listed
      const matched = parsed.origin === undefined ? all : all.filter((run) => run.origin?.kind === parsed.origin)
      // Read over every matched run, so a run in the period still leaves out what its children cost.
      const own = Store.ownUsage(matched)
      const { since } = parsed
      const source =
        since === undefined
          ? matched
          : matched.filter((run) => run.status === "running" || (run.finishedAt ?? run.createdAt) >= since)
      const teams = groupBy === "team" ? workspaces.allTeams() : []
      const teamOf = (userID: string | undefined) =>
        userID === undefined ? undefined : Spend.payingTeam(userID, teams, deps.settings().quotas.payingTeams)
      const buckets = new Map<string, Usage.Row>()
      for (const run of source) {
        const team = groupBy === "team" ? teamOf(run.userID) : undefined
        const key =
          groupBy === "user"
            ? (run.userID ?? "unowned")
            : groupBy === "agent"
              ? run.agentID
              : groupBy === "team"
                ? (team?.id ?? "none")
                : run.model
        const existing = buckets.get(key) ?? {
          key,
          ...(groupBy === "agent" ? { label: run.agent } : {}),
          ...(team ? { label: team.name } : {}),
          runs: 0,
          usage: TokenUsage.empty(),
        }
        buckets.set(key, {
          ...existing,
          runs: existing.runs + 1,
          usage: TokenUsage.add(existing.usage, own.get(run.id) ?? TokenUsage.empty()),
        })
      }
      const rows = [...buckets.values()].toSorted(
        (a, b) => b.usage.cost - a.usage.cost || b.runs - a.runs || a.key.localeCompare(b.key),
      )
      return {
        groupBy,
        rows,
        totals: rows.reduce((sum, row) => TokenUsage.add(sum, row.usage), TokenUsage.empty()),
        generatedAt: new Date().toISOString(),
      }
    },
    auditRun: async (runID, actor) => {
      const run = await runs.get(runID)
      if (!run || !workspaces.mayAuditRun(run, actor)) return undefined
      const reader = Access.canManage(run.userID ?? null, actor) ? actor : { ...actor, role: "admin" as const }
      return RunAudit.read(
        {
          runs,
          release: (agentID, version) => deps.versionRecordOfAgent(agentID, version)?.release,
          declaredInputs: (agentID, version) => {
            const spec = version === undefined ? deps.spec(agentID) : deps.versionRecordOfAgent(agentID, version)?.spec
            return Inputs.formFields(spec?.io?.input?.schema).map((field) => field.name)
          },
          toolboxName: deps.toolboxName,
          scores: (id) => deps.scoring.scores.listByRun(id),
          evaluations: (id) => deps.scoring.evaluations.listByRun(id),
          secrets: deps.runSecretValues,
        },
        runID,
        reader,
      )
    },
    auditAuth: async (query = {}) => AuditReport.auth(deps.auditStore, query, await deps.identityEvents?.()),
    auditConfig: (query = {}) => AuditReport.config(deps.auditStore, query),
  }
  return { api }
}
