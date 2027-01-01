export * as EvidencePackView from "./evidence-pack"

import { Redact } from "@xone/agent/redact"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentTest } from "@xone/contracts/agent-test"
import type { Auth } from "@xone/contracts/auth"
import { EvidencePack } from "@xone/contracts/evidence-pack"
import type { Release } from "@xone/contracts/release"

import type { AgentStore } from "./agent-store"
import type { AgentTestStore } from "./agent-test-store"
import { Revision } from "./revision"

const NR = EvidencePack.NOT_RECORDED

export interface Input {
  store: Pick<AgentStore.Store, "versions" | "releaseReports" | "releaseHistory">
  tests: Pick<AgentTestStore.Store, "listCases" | "listRuns">
  record: (agentID: string) => Promise<AgentRecord.Info | undefined>
  accounts: () => Promise<readonly { id: string; name: string }[]>
  providerName: (providerID: string) => string | undefined
  toolboxName: (toolboxID: string) => string | undefined
  knowledgeBaseName: (baseID: string) => string | undefined
  /** Throws unless the actor may read the agent. */
  requireRead: (agentID: string, actor: Auth.Actor) => void
  /** Whether this version is from before the agent was shared, and not this person's to see. */
  sealed?: (agentID: string, version: number, actor: Auth.Actor) => boolean
  /** Every secret value the named people's work could have touched. */
  secrets: (userIDs: string[]) => string[]
}

export function create(deps: Input) {
  /** Undefined when the agent has no such version. */
  return async (agentID: string, version: number, actor?: Auth.Actor): Promise<EvidencePack.Info | undefined> => {
    const versions = await deps.store.versions(agentID)
    const found = versions.find((entry) => entry.version === version)
    if (!found) return undefined
    if (actor) deps.requireRead(agentID, actor)
    if (actor && deps.sealed?.(agentID, version, actor)) return undefined
    const [record, accounts, reports, movements, cases] = await Promise.all([
      deps.record(agentID),
      deps.accounts(),
      deps.store.releaseReports(agentID),
      deps.store.releaseHistory(agentID),
      deps.tests.listCases(agentID),
    ])
    const runs = (await Promise.all(cases.map((entry) => deps.tests.listRuns(agentID, entry.id)))).flat()
    const names = new Map(accounts.map((account) => [account.id, account.name]))
    const person = (id: string): EvidencePack.Person => ({ id, name: names.get(id) ?? NR })
    const governance = found.governance
    const manifest = found.release?.manifest
    const previous = versions.filter((entry) => entry.version < version).toSorted((a, b) => b.version - a.version)[0]

    const decision = (given: NonNullable<AgentStore.VersionRecord["governance"]>["approval"]) =>
      given
        ? {
            by: { id: given.by, name: names.get(given.by) ?? given.byName },
            at: given.at,
            note: given.note ?? NR,
            route: given.source,
            builtItToo: governance!.contributors.includes(given.by),
          }
        : NR

    const about = runs
      .filter(
        (run) =>
          run.status !== "pending" &&
          run.status !== "running" &&
          ((run.identity?.target.kind === "version" &&
            run.identity.target.version === version &&
            run.identity.target.hash === found.hash) ||
            (found.release !== undefined && run.identity?.digest === found.release.digest)),
      )
      .toSorted((a, b) => a.id.localeCompare(b.id))
    const compared = reports
      .filter((report) => report.candidate.version === version)
      .toSorted((a, b) => a.id.localeCompare(b.id))
    const moved = movements
      .filter((entry) => entry.version === version)
      .toSorted((a, b) => a.label.localeCompare(b.label) || a.revision - b.revision)

    const pack: EvidencePack.Info = {
      format: EvidencePack.VERSION,
      agent: { id: agentID, name: found.spec.name },
      version,
      publishedAt: found.createdAt,
      contentHash: found.hash,
      releaseDigest: found.release?.digest ?? NR,
      builtBy: {
        publishedBy: person(found.author),
        contributors: governance ? governance.contributors.map(person) : NR,
        incomplete: governance?.incomplete ?? false,
      },
      approval: decision(governance?.approval),
      rejection: decision(governance?.rejection),
      owner: record
        ? {
            owner: record.ownerID ? person(record.ownerID) : NR,
            backupOwner: record.backupOwnerID ? person(record.backupOwnerID) : NR,
            teamID: record.teamID ?? NR,
            purpose: record.purpose || NR,
            scope: record.scope,
            riskTier: record.riskTier ?? NR,
            ownerConfirmedAt: record.ownerConfirmedAt ?? NR,
          }
        : NR,
      models: manifest ? models(manifest, deps.providerName) : NR,
      data: manifest ? data(manifest, deps) : NR,
      tests: {
        runs: about.length ? about.map((run) => testRun(run, cases)) : NR,
        releaseReports: compared.length
          ? compared.map((report) => ({
              id: report.id,
              label: report.label,
              createdAt: report.createdAt,
              createdBy: person(report.createdBy),
              model: report.model,
              comparedWith: report.baseline?.version ?? null,
              regressions: report.summary.regressions,
              missing: report.summary.missing,
              failedCritical: report.summary.failedCritical,
              blockers: report.blockers,
              cases: report.cases.map(({ caseID, name, critical, outcome }) => ({ caseID, name, critical, outcome })),
            }))
          : NR,
      },
      releases: moved.length
        ? moved.map((entry) => ({
            label: entry.label,
            revision: entry.revision,
            at: entry.createdAt,
            by: person(entry.actor),
            from: entry.previousVersion,
            reportID: entry.reportID ?? null,
            reason: entry.reason ?? NR,
            restored: entry.restored ?? false,
          }))
        : NR,
      changes: {
        changelog: found.changelog ?? NR,
        previousVersion: previous?.version ?? null,
        fields: previous ? Revision.diffAgent(previous.spec, found.spec).fields : [],
      },
    }
    const people = [
      actor?.id,
      found.author,
      record?.ownerID,
      record?.backupOwnerID,
      ...(governance?.contributors ?? []),
    ].filter((id): id is string => !!id)
    return Redact.value(pack, deps.secrets([...new Set(people)])) as EvidencePack.Info
  }
}

const testRun = (run: AgentTest.Run, cases: readonly AgentTest.Case[]): EvidencePack.TestRun => ({
  runID: run.id,
  caseID: run.caseID,
  caseName: cases.find((entry) => entry.id === run.caseID)?.name ?? NR,
  status: run.status,
  model: run.model,
  startedAt: run.createdAt,
  digest: run.identity?.digest ?? NR,
  assertions: { passed: run.results.filter((result) => result.passed).length, total: run.results.length },
})

/** Every node of the release with its delegation path. */
function paths(node: Release.Node, path = "agent"): { path: string; node: Release.Node }[] {
  return [{ path, node }, ...node.subagents.flatMap((entry) => paths(entry.node, `${path}/${entry.ref}`))]
}

function models(manifest: Release.Manifest, providerName: Input["providerName"]): EvidencePack.Model[] {
  const provider = (id: string | null) => (id ? { id, name: providerName(id) ?? NR } : null)
  return paths(manifest.agent).flatMap(({ path, node }) => {
    const entry = (use: string, providerID: string | null, model: string | null, location?: string) => ({
      agent: path,
      use,
      provider: provider(providerID),
      model: model ?? NR,
      processingLocation: location ?? NR,
    })
    const chosen = (use: string, model: Release.Model) => [
      entry(use, model.provider, model.model, model.location),
      ...model.fallbacks.map((fallback) => entry("fallback", fallback.provider, fallback.model)),
      ...(model.alternatives ?? []).map((other) => entry("alternative", other.provider, other.model)),
    ]
    const judge = node.completion?.judge
    const compaction = node.platform.compaction.model
    return [
      ...chosen("main", node.model),
      ...(node.routing ? [...node.routing.rules, node.routing.default] : []).flatMap((choice) =>
        choice.model ? chosen("routing", choice.model) : [],
      ),
      ...(judge?.model ? [entry("judge", judge.provider ?? null, judge.model)] : []),
      ...(compaction ? [entry("compaction", compaction.provider, compaction.model)] : []),
      ...node.guardrails.flatMap((guardrail) => (guardrail.model ? [entry("guardrail", null, guardrail.model)] : [])),
    ]
  })
}

function data(manifest: Release.Manifest, names: Pick<Input, "knowledgeBaseName" | "toolboxName">): EvidencePack.Data {
  const nodes = paths(manifest.agent)
  return {
    knowledgeBases: nodes.flatMap(({ path, node }) =>
      node.knowledgeBases.map((base) => ({
        agent: path,
        id: base.id,
        name: names.knowledgeBaseName(base.id) ?? NR,
        description: base.description,
      })),
    ),
    tools: nodes.flatMap(({ path, node }) =>
      node.tools.map((tool) => ({
        agent: path,
        tool: tool.toolName,
        source: tool.sourceID,
        toolbox: tool.toolboxID
          ? {
              id: tool.toolboxID,
              name: names.toolboxName(tool.toolboxID) ?? NR,
              version: tool.toolboxVersion ?? NR,
            }
          : null,
      })),
    ),
    guardrails: nodes.flatMap(({ path, node }) =>
      node.guardrails.map(({ id, name, version }) => ({ agent: path, id, name, version })),
    ),
    delegates: nodes
      .slice(1)
      .map(({ path, node }) => ({ agent: path, agentID: node.agentID, version: node.version ?? NR })),
  }
}
