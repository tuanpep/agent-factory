export * as A2aPush from "./push"

import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import type { Push } from "@xone/builder/push"
import type { PushStore } from "@xone/builder/push-store"

import { type Caller, runnable } from "../mcp/server"
import { boundKey, owns, updateOf } from "./server"

export type Service = ReturnType<typeof create>

/**
 * Tells A2A callers about their tasks without an open request. `check` reads each task that still has a setting to be
 * told and queues what `GetTask` would show its creator; it keeps nothing of its own, so it is safe after a restart and
 * on several servers. `allowed` is asked again before each send.
 */
export function create(options: {
  app: Builder.Info
  push: () => Push.Service
  identity: IdentityStore.Store
  /** Where Chat is, as the endpoint has it, so a notification reads as the task does. */
  chatURL?: string
}) {
  const { app, identity, chatURL } = options
  const running = new Set<Promise<void>>()

  /** The caller a setting's creator is, while the account and key it used still work. */
  const callerOf = async (owner: PushStore.Owner, agentID: string): Promise<Caller | undefined> => {
    const account = await identity.user(owner.userID)
    if (!account || account.disabled) return undefined
    const actor = Access.actor(account)
    if (owner.keyID === undefined) return { actor, agentKey: undefined, approvals: "none", owner: actor.id }
    if ((await app.agentKeys.runAs(agentID, owner.keyID)) !== owner.userID) return undefined
    return { actor, agentKey: { id: owner.keyID, agentID }, approvals: "none", owner: owner.keyID }
  }

  /** The task as its creator is told of it. Access is not looked at here but before each send. */
  const tell = async (taskID: string) => {
    const push = options.push()
    const run = await app.engine.store.get(taskID)
    if (!run) return push.forget(taskID)
    for (const { id, owner } of await push.owners(taskID)) {
      if (!owner) continue
      const account = await identity.user(owner.userID)
      if (!account) {
        await push.delete(taskID, id)
        continue
      }
      const actor = Access.actor(account)
      const agentKey = owner.keyID === undefined ? undefined : { id: owner.keyID, agentID: run.agentID }
      const update = await updateOf(app, run, { actor, agentKey, approvals: "none", owner: actor.id }, chatURL)
      if (update) await push.notify(update, id)
    }
  }

  /** One task failing to be read must not hold back the others. */
  const report = (taskID: string) => (cause: unknown) =>
    console.error(`Could not check ${taskID} for notifications:`, cause instanceof Error ? cause.message : cause)

  return {
    /** Whether the creator of a setting may still read its task: what `GetTask` over A2A would answer. */
    async allowed(config: PushStore.ConfigRecord) {
      if (!config.owner || !app.settings.current().a2aServer.enabled) return false
      const run = await app.engine.store.get(config.taskID)
      if (!run) return false
      await app.workspaces.refresh()
      const caller = await callerOf(config.owner, run.agentID)
      if (!caller || !owns(run, run.agentID, caller)) return false
      await app.projects.refresh()
      if (!(await app.projects.readable([run], caller.actor)).length) return false
      if (!runnable(app, caller, "a2a").some((spec) => spec.id === run.agentID)) return false
      if (app.workspaces.enforced() && app.workspaces.hides("run", run.id, caller.actor)) return false
      return !(await boundKey(app, caller))
    },
    /** Queues what has changed, for one task or for every watched one. */
    async check(taskID?: string) {
      const current = (async () => {
        for (const id of taskID === undefined ? await options.push().watched() : [taskID])
          await tell(id).catch(report(id))
      })()
      running.add(current)
      await current.finally(() => running.delete(current))
    },
    /** Waits for the checks in progress. */
    async close() {
      await Promise.allSettled(running)
    },
  }
}
