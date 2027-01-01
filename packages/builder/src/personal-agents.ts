export * as PersonalAgents from "./personal-agents"

import type { Tool } from "@xone/agent/tool"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { PersonalAgent } from "@xone/contracts/personal-agent"
import type { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"
import { Governance } from "./governance"

/** Said wherever a personal agent right is refused. */
export const REFUSAL =
  "Personal agents are switched off for you. An admin can add your team to the personal agent setting in the platform settings."

export type Right = "create" | "submit" | "schedule"

/** What stays private of an agent that was personal before it was shared. */
export interface Seal {
  ownerID: string
  /** Runs and conversations from before this are the owner's alone. */
  until: string
  /** The first version everyone may see. */
  sharedVersion: number
}

export interface Input {
  /** Each promoted agent's seal. */
  seals: ReadonlyMap<string, Seal>
  /** Each personal agent and its owner, retired ones included. Shared agents are not in it. */
  owners: ReadonlyMap<string, string>
  /** Read from the store on every check, so a change made on another server counts on the next request. */
  settings: () => Promise<Settings.Info>
  /** Read again before each check, for the same reason. */
  refreshTeams: () => Promise<void>
  inTeam: (teamID: string, userID: string) => boolean
  teamsOf: (userID: string) => PersonalAgent.Rights["teams"]
}

/**
 * Who owns which personal agent, and who may make them. A personal agent is its owner's alone: everyone else, admins
 * included, treats it as one that does not exist.
 */
export function create(deps: Input) {
  const allowed = async (userID: string) => {
    const [settings] = await Promise.all([deps.settings(), deps.refreshTeams()])
    return settings.personalAgents.teams.some((teamID) => deps.inTeam(teamID, userID))
  }
  return {
    owner: (agentID: string) => deps.owners.get(agentID),
    hidden: (agentID: string, userID: string | undefined) => Access.hiddenFrom(deps.owners.get(agentID), userID),
    /** Whether any personal agent exists, retired ones included, or anything private from one that was shared. */
    any: () => deps.owners.size > 0 || deps.seals.size > 0,
    /** A run or conversation from before its agent was shared, asked for by someone else. */
    sealedRun: (
      run: { agentID?: string | null; userID?: string | null; createdAt?: string },
      viewerID: string | undefined,
    ) => {
      const seal = run.agentID ? deps.seals.get(run.agentID) : undefined
      if (!seal || seal.ownerID === viewerID) return false
      return run.createdAt === undefined ? run.userID === seal.ownerID : run.createdAt <= seal.until
    },
    /** A version from before the agent was shared. Only its creator and approvers see it, and none of them runs it. */
    sealedVersion: (agentID: string, version: number, viewer?: Access.Person) => {
      const seal = deps.seals.get(agentID)
      if (!seal || version >= seal.sharedVersion) return false
      return !viewer || (viewer.id !== seal.ownerID && !Access.canDecide(viewer))
    },
    /** The agents this person must not learn about. */
    hiddenIDs: (userID: string) =>
      [...deps.owners].flatMap(([agentID, owner]) => (Access.hiddenFrom(owner, userID) ? [agentID] : [])),
    allowed,
    rights: async (userID: string): Promise<PersonalAgent.Rights> => {
      const may = await allowed(userID)
      const teams = deps.teamsOf(userID)
      return { create: may, submit: may, schedule: may, teams, ...(may ? {} : { message: REFUSAL }) }
    },
    require: async (userID: string, _right: Right) => {
      if (!(await allowed(userID))) throw new Access.ForbiddenError(REFUSAL)
    },
  }
}

export type Service = ReturnType<typeof create>

/** Whether calls of this toolbox would use a credential its owner or the platform holds, not the person running it. */
export function sharedCredential(spec: Toolbox.Spec): boolean {
  return (
    spec.sources.some((source) => {
      if (source.type === "mcp") return Object.keys(source.transport.headers).length > 0
      return source.type !== "native" && source.credentials.length > 0
    }) || (spec.auth ?? []).some((scheme) => scheme.type === "oauth2" && scheme.flow === "clientCredentials")
  )
}

/** Why a compiled personal agent may not be saved: it only reads, and only with its owner's own access. */
export function toolErrors(
  tools: readonly Tool.Info[],
  toolbox: (id: string, build: number | undefined) => Toolbox.Spec | undefined,
): AgentSpec.FieldError[] {
  return tools.flatMap((tool) => {
    if (Governance.riskOf(tool) !== "read")
      return [{ path: ["tools"], message: `A personal agent only reads, and '${tool.name}' changes something` }]
    const spec = tool.pin?.toolboxID ? toolbox(tool.pin.toolboxID, tool.pin.toolboxVersion) : undefined
    return spec && sharedCredential(spec)
      ? [{ path: ["tools"], message: `A personal agent cannot use the shared credential behind '${tool.name}'` }]
      : []
  })
}

/** Why this person may not keep another agent, given the ones saved and not merely being tried. */
export function limitRefusal(
  owners: ReadonlyMap<string, string>,
  userID: string,
  limit: number,
  counts: (agentID: string) => boolean,
): string | undefined {
  const kept = [...owners].filter(([agentID, owner]) => owner === userID && counts(agentID))
  return kept.length < limit ? undefined : `You have ${limit} personal agents already. Delete one to make another.`
}
