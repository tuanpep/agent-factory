export * as ChatPreferences from "./chat-preferences"

import type { Preferences } from "@xone/contracts/preferences"

import type { Builder } from "./builder"
import { conflictFields } from "./domains/shared"
import type { RegistryStore } from "./registry-store"
import { Revision } from "./revision"
import type { Workspaces } from "./workspaces"

/** Everything chat preferences need from the Builder. */
export interface Input {
  store: Pick<RegistryStore.Store, "preferences" | "setPreferences">
  /** The install-wide preferences as stored when the Builder was created. */
  initial: Revision.Entry<Preferences.Info>
  /** With enforced workspaces, pins are kept per user and workspace. */
  workspaces: Pick<
    Workspaces.Service,
    "enforced" | "targetWorkspace" | "preferences" | "putPreferences" | "workspaceOf"
  >
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

export function create(deps: Input) {
  const { workspaces } = deps
  let preferences = deps.initial

  const api: Builder.Info["preferences"] = {
    get: async (actor, workspaceID) => {
      if (!actor || !workspaces.enforced())
        return { ...(await deps.store.preferences()), revision: preferences.revision }
      const workspace = workspaces.targetWorkspace(actor, workspaceID)
      const stored = await workspaces.preferences(actor.id, workspace)
      const pins = stored?.pinnedAgentIDs ?? (await deps.store.preferences()).pinnedAgentIDs
      return { pinnedAgentIDs: pinsIn(workspace, pins), revision: stored?.revision ?? 0 }
    },
    update: (input, actor, workspaceID) =>
      deps.serialize(async () => {
        if (actor && workspaces.enforced()) {
          const workspace = workspaces.targetWorkspace(actor, workspaceID)
          const stored = await workspaces.preferences(actor.id, workspace)
          const revision = (stored?.revision ?? 0) + 1
          if (input.revision !== undefined && stored && input.revision !== stored.revision)
            return {
              conflict: {
                fields: conflictFields("Chat preferences changed in storage; reload and retry."),
                current: { pinnedAgentIDs: pinsIn(workspace, stored.pinnedAgentIDs), revision: stored.revision },
              },
            }
          const pinnedAgentIDs = pinsIn(workspace, input.pinnedAgentIDs ?? stored?.pinnedAgentIDs ?? [])
          await workspaces.putPreferences({ userID: actor.id, workspaceID: workspace, pinnedAgentIDs, revision })
          return { pinnedAgentIDs, revision }
        }
        const next = { pinnedAgentIDs: input.pinnedAgentIDs ?? preferences.value.pinnedAgentIDs }
        const expectedRevision = input.revision ?? preferences.revision
        let entry: Revision.Entry<Preferences.Info>
        try {
          entry = await deps.store.setPreferences(next, expectedRevision)
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const current = cause.current as Revision.Entry<Preferences.Info> | undefined
          if (current) preferences = current
          return {
            conflict: {
              fields: conflictFields("Chat preferences changed in storage; reload and retry."),
              current: current ? { ...current.value, revision: current.revision } : undefined,
            },
          }
        }
        preferences = entry
        return { ...entry.value, revision: entry.revision }
      }),
  }

  function pinsIn(workspaceID: string, agentIDs: readonly string[]) {
    return agentIDs.filter((id) => workspaces.workspaceOf("agent", id) === workspaceID)
  }

  return {
    api,
    /** Makes reloaded preferences the ones in force. */
    adopt: (entry: Revision.Entry<Preferences.Info>) => {
      preferences = entry
    },
  }
}
