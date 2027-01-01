export * as ReleaseRule from "./release-rule"

import type { Agent } from "@xone/agent/agent"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Run } from "@xone/contracts/run"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Definitions } from "./domains/definitions"
import { ReleaseApproval } from "./release-approval"

export interface Input {
  mode: () => "observe" | "enforce"
  /** Whether workspace isolation is on, which is what lets people who are not admins build. */
  isolated: () => boolean
  store: Pick<AgentStore.Store, "editors" | "recordEditor">
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  record: (agentID: string) => AgentRecord.Info | undefined
  /** Whether this version is from before the agent was shared, which nobody runs. */
  sealed?: (agentID: string, version: number) => boolean
  accounts: () => Promise<{ id: string; role: Auth.Role; approver?: boolean; disabled: boolean; service?: boolean }[]>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
}

export type Service = ReturnType<typeof create>

/** Separation of duties: who built a version, who may approve it, and which versions a shared agent may run. */
export function create(deps: Input) {
  const { agentVersionRecords, agentMaintainers } = deps.definitions
  const enforced = () => deps.mode() === "enforce"
  const shared = (agentID: string) =>
    !deps.definitions.personalOwners.has(agentID) && deps.record(agentID)?.scope !== "personal"
  /** True when this agent runs only approved versions. */
  const held = (agentID: string) => enforced() && shared(agentID)
  const versionOf = (agentID: string, version: number) =>
    agentVersionRecords.get(agentID)?.find((entry) => entry.version === version)

  /** Someone who builds on a workspace role rather than as an admin. Their work never goes live on their say alone. */
  const builder = (actor: Auth.Actor) => deps.isolated() && !Access.isAdmin(actor)

  /** True when this version may serve only once another person has approved it. */
  const needsApproval = (agentID: string, governance: ReleaseApproval.Governance | undefined) =>
    held(agentID) || (shared(agentID) && governance?.secondPerson === true)

  function runnable(agentID: string, version: number) {
    if (deps.sealed?.(agentID, version)) return false
    const record = versionOf(agentID, version)
    if (!needsApproval(agentID, record?.governance)) return true
    return !!record?.release && ReleaseApproval.approved(record.governance)
  }

  /** Why a builder may not make a version they worked on live: nobody else has approved it. */
  function ownWorkRefusal(agentID: string, version: number, actor: Auth.Actor): string | undefined {
    const record = versionOf(agentID, version)
    if (!record || !shared(agentID) || !builder(actor) || ReleaseApproval.approved(record.governance)) return undefined
    return contributorsOf(record).includes(actor.id)
      ? `You built version ${version}, so another person has to approve it before it can be live.`
      : undefined
  }

  /** Why a run may not use this definition. Drafts are answered by who is asking, in admission. */
  function refusal(agentID: string, target: Run.Target | undefined): string | undefined {
    if (target?.kind !== "version" || runnable(agentID, target.version)) return undefined
    return versionOf(agentID, target.version)?.release
      ? `Version ${target.version} of this agent has not been approved by a second person, so it cannot run.`
      : `Version ${target.version} of this agent must be published again and approved before it can run.`
  }

  /** The first refusal of an agent or of any agent it may delegate to. */
  function treeRefusal(agent: Agent.Info, seen = new Set<Agent.Info>()): string | undefined {
    if (seen.has(agent)) return undefined
    seen.add(agent)
    return (
      refusal(agent.id, agent.target) ??
      agent.children?.reduce<string | undefined>((found, child) => found ?? treeRefusal(child, seen), undefined)
    )
  }

  /** Who built the draft revision about to be published: everyone who saved it since the last approved version. */
  async function contributorsOfDraft(
    agentID: string,
    revision: number | undefined,
    publisher: string,
  ): Promise<ReleaseApproval.Governance> {
    const covered = Math.max(
      0,
      ...(agentVersionRecords.get(agentID) ?? []).flatMap((record) =>
        ReleaseApproval.approved(record.governance) && record.release ? [record.release.revision] : [],
      ),
    )
    const editors = await deps.store.editors(agentID)
    const incomplete = covered === 0 && !editors.some((editor) => editor.revision === 1)
    return {
      contributors: ReleaseApproval.unique([
        ...editors
          .filter((editor) => editor.revision > covered && (revision === undefined || editor.revision <= revision))
          .map((editor) => editor.userID),
        publisher,
        // Drafts saved before contributors were recorded: whoever maintains the agent could have written them.
        ...(incomplete ? (agentMaintainers.get(agentID) ?? []) : []),
      ]),
      ...(incomplete ? { incomplete: true } : {}),
    }
  }

  /** Who built a published version, as far as it is known. */
  function contributorsOf(record: AgentStore.VersionRecord): string[] {
    return record.governance?.contributors ?? ReleaseApproval.unique([record.author])
  }

  /** Who built a change request: its author, and whoever built its base while nobody has approved that. */
  function contributorsOfChange(agentID: string, change: { authorID: string; baseVersion: number }): string[] {
    const base = versionOf(agentID, change.baseVersion)
    return ReleaseApproval.unique([
      change.authorID,
      ...(base && !ReleaseApproval.approved(base.governance) ? contributorsOf(base) : []),
    ])
  }

  /** Refuses, and records, a contributor approving their own work once governance is enforced. */
  async function requireSecondPerson(
    type: Audit.ConfigType,
    actor: Auth.Actor,
    target: string,
    version: number | null,
    hash: string | null,
    contributors: string[],
  ) {
    if ((!enforced() && !builder(actor)) || !contributors.includes(actor.id)) return
    await deps.recordConfig(type, actor.id, target, version, hash, contributors)
    throw new Access.ForbiddenError(ReleaseApproval.CONTRIBUTOR_REFUSAL)
  }

  /** Enabled people with the approver duty. */
  async function approvers(): Promise<string[]> {
    return (await deps.accounts())
      .filter((account) => !account.disabled && !account.service && Access.canDecide(account))
      .map((account) => account.id)
  }

  return {
    enforced,
    shared,
    held,
    builder,
    needsApproval,
    ownWorkRefusal,
    runnable,
    refusal,
    treeRefusal,
    contributorsOfDraft,
    contributorsOf,
    contributorsOfChange,
    requireSecondPerson,
    approvers,
    recordEditor: async (agentID: string, actor: Auth.Actor | undefined, revision: number) => {
      if (actor) await deps.store.recordEditor(agentID, { userID: actor.id, revision })
    },
  }
}
