export * as RunRedaction from "./run-redaction"

import { Redact } from "@xone/agent/redact"
import { Store } from "@xone/agent/store"
import type { Event } from "@xone/contracts/event"

import type { AgentStore } from "./agent-store"
import type { Workspaces } from "./workspaces"

/** Everything the run store needs to redact what it writes and place what it creates. */
export interface Input {
  runs: Store.Store
  agents: Pick<AgentStore.Store, "sessionLabel" | "sessionLabels" | "deleteSessionLabel">
  workspaces: Pick<Workspaces.Service, "place" | "workspaceOf">
  /** The plaintext values each running run must never have stored. */
  runSecrets: Map<string, string[]>
  secretValuesForPins: (pins: Store.CreateInput["pins"], userID: string | null) => Promise<string[]>
  runSecretValues: (runID: string) => Promise<string[]>
  redactionValues: () => string[]
  completed: (runID: string) => void
  forget: (runIDs: string[]) => Promise<unknown>
}

/** The run store every other part writes through: secrets are redacted before anything is stored. */
export function wrap(deps: Input): Store.Store {
  const { workspaces, runSecrets, secretValuesForPins, runSecretValues, redactionValues } = deps

  const runs: Store.Store = {
    ...deps.runs,
    create: async (input) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      const created = await deps.runs.create(Redact.value(input, values) as Store.CreateInput)
      await workspaces.place("run", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    continueSession: async (input, previousRunID, title) => {
      const values = await secretValuesForPins(input.pins, input.userID ?? null)
      runSecrets.set(input.id, values)
      const created = await deps.runs.continueSession(
        Redact.value(input, values) as Parameters<Store.Store["continueSession"]>[0],
        previousRunID,
        title === undefined ? undefined : Redact.text(title, values),
      )
      if (created) await workspaces.place("run", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    append: async (runID, input, owner) => {
      const values = await runSecretValues(runID)
      return deps.runs.append(runID, Redact.value(input, values) as Event.Input, owner)
    },
    finish: async (runID, owner, outcome) => {
      const values = await runSecretValues(runID)
      const event = await deps.runs.finish(runID, owner, Redact.value(outcome, values) as Store.Outcome)
      // The live stream was flushed before this, so nothing needs the run's plaintext values any more.
      runSecrets.delete(runID)
      if (event) {
        deps.completed(runID)
      }
      return event
    },
    saveResult: async (owner, input) => {
      const values = await runSecretValues(input.runID)
      return deps.runs.saveResult(owner, Redact.value(input, values) as Store.ResultInput)
    },
    saveTaskList: async (sessionID, expectedRevision, value, run) => {
      // A person's edit has no run; the engine has already removed their own secrets (`secretsOf`).
      const values = run ? await runSecretValues(run.runID) : redactionValues()
      const safe = Redact.value(value, values) as Parameters<Store.Store["saveTaskList"]>[2]
      return deps.runs.saveTaskList(sessionID, expectedRevision, safe, run)
    },
    sendMessage: async (runID, message, liveSince, tainted, request) => {
      const values = await runSecretValues(runID)
      return deps.runs.sendMessage(
        runID,
        Redact.text(message, values),
        liveSince,
        tainted,
        request && (Redact.value(request, values) as Store.RequestInput),
      )
    },
    relay: (signal) => deps.runs.relay(signal),
    checkpoint: async (runID, snapshot, owner) => {
      const values = await runSecretValues(runID)
      const safe = Redact.value(snapshot, values) as Parameters<Store.Store["checkpoint"]>[1]
      return deps.runs.checkpoint(runID, safe, owner)
    },
    createSession: async (input) => {
      const values = redactionValues()
      const created = await deps.runs.createSession(
        Redact.value(input, values) as Parameters<Store.Store["createSession"]>[0],
      )
      await workspaces.place("session", created.id, workspaces.workspaceOf("agent", created.agentID))
      return created
    },
    getSession: async (sessionID) => {
      const session = await deps.runs.getSession(sessionID)
      return session && withSessionLabel(session)
    },
    listSessions: async (query) => {
      const page = await deps.runs.listSessions(query)
      if (!page.items.length) return page
      const labels = await deps.agents.sessionLabels(page.items.map((session) => session.id))
      return {
        ...page,
        items: page.items.map((session) =>
          labels[session.id] === undefined ? session : { ...session, label: labels[session.id] },
        ),
      }
    },
    updateSession: async (sessionID, input) => {
      const values = redactionValues()
      const updated = await deps.runs.updateSession(
        sessionID,
        Redact.value(input, values) as Parameters<Store.Store["updateSession"]>[1],
      )
      return updated && withSessionLabel(updated)
    },
    deleteSession: async (sessionID) => {
      const runIDs = (await Store.withDelegated(deps.runs, await deps.runs.runs(sessionID))).map((run) => run.id)
      const deleted = await deps.runs.deleteSession(sessionID)
      if (deleted) await deps.agents.deleteSessionLabel(sessionID)
      if (deleted) await deps.forget(runIDs)
      return deleted
    },
    deleteRun: async (runID) => {
      const roots = [...(await deps.runs.getRuns([runID])).values()]
      const runIDs = (await Store.withDelegated(deps.runs, roots)).map((run) => run.id)
      const deleted = await deps.runs.deleteRun(runID)
      if (deleted) await deps.forget(runIDs)
      return deleted
    },
    renameSession: (sessionID, from, to) => {
      const values = redactionValues()
      return deps.runs.renameSession(sessionID, Redact.text(from, values), Redact.text(to, values))
    },
  }
  async function withSessionLabel(session: Store.SessionRecord): Promise<Store.SessionRecord> {
    const label = await deps.agents.sessionLabel(session.id)
    return label === undefined ? session : { ...session, label }
  }
  return runs
}
