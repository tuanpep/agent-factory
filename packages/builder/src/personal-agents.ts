export * as PersonalAgents from "./personal-agents"

import type { PersonalAgent } from "@xone/contracts/personal-agent"
import type { Settings } from "@xone/contracts/settings"

import { Access } from "./access"

/** Said wherever a personal agent right is refused. */
export const REFUSAL =
  "Personal agents are switched off for you. An admin can add your team to the personal agent setting in the platform settings."

export type Right = "create" | "submit" | "schedule"

export interface Input {
  /** Each personal agent and its owner, retired ones included. Shared agents are not in it. */
  owners: ReadonlyMap<string, string>
  /** Read from the store on every check, so a change made on another server counts on the next request. */
  settings: () => Promise<Settings.Info>
  /** Read again before each check, for the same reason. */
  refreshTeams: () => Promise<void>
  inTeam: (teamID: string, userID: string) => boolean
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
    /** Whether any personal agent exists, retired ones included. */
    any: () => deps.owners.size > 0,
    /** The agents this person must not learn about. */
    hiddenIDs: (userID: string) =>
      [...deps.owners].flatMap(([agentID, owner]) => (Access.hiddenFrom(owner, userID) ? [agentID] : [])),
    allowed,
    rights: async (userID: string): Promise<PersonalAgent.Rights> => {
      const may = await allowed(userID)
      return { create: may, submit: may, schedule: may, ...(may ? {} : { message: REFUSAL }) }
    },
    require: async (userID: string, _right: Right) => {
      if (!(await allowed(userID))) throw new Access.ForbiddenError(REFUSAL)
    },
  }
}

export type Service = ReturnType<typeof create>
