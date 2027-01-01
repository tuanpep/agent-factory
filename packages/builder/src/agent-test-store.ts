export * as AgentTestStore from "./agent-test-store"

import { AgentTest } from "@xone/contracts/agent-test"
import type { SharedExample } from "@xone/contracts/shared-example"

/**
 * Default number of run records kept per case when the caller does not pass a platform setting.
 * Retention always keeps at least the latest run for the case.
 */
export const DEFAULT_KEEP_LAST = 20

export interface CreateRunOptions {
  /** Keep at most this many newest runs for the case. Values below 1 still keep the latest run. */
  keepLast?: number
}

/** The most shared examples kept waiting for one agent. */
export const MAX_EXAMPLES = 100

/** How many newest runs to retain for a case: at least one (the latest). */
export function retainCount(keepLast: number | undefined = DEFAULT_KEEP_LAST) {
  return Math.max(1, Math.floor(keepLast ?? DEFAULT_KEEP_LAST))
}

/** Saved agent test cases and their run records, scoped by agent. */
export interface Store {
  listCases(agentID: string): Promise<AgentTest.Case[]>
  getCase(agentID: string, caseID: string): Promise<AgentTest.Case | undefined>
  createCase(record: AgentTest.Case): Promise<AgentTest.Case>
  /** Undefined when no case has that agent and id. */
  updateCase(record: AgentTest.Case): Promise<AgentTest.Case | undefined>
  /** False when no case has that agent and id. Cascades to its runs. */
  removeCase(agentID: string, caseID: string): Promise<boolean>

  removeRun(agentID: string, runID: string): Promise<void>
  /** Newest first. */
  listRuns(agentID: string, caseID: string): Promise<AgentTest.Run[]>
  getRun(agentID: string, runID: string): Promise<AgentTest.Run | undefined>
  /**
   * Inserts a run and trims older runs for the same case beyond `keepLast`.
   * The newest run for the case is never deleted.
   */
  createRun(agentID: string, run: AgentTest.Run, options?: CreateRunOptions): Promise<AgentTest.Run>
  /** Updates status and results of an existing run; does not change retention. Undefined when missing. */
  updateRun(agentID: string, run: AgentTest.Run): Promise<AgentTest.Run | undefined>

  /** Examples people shared, newest first. */
  listExamples(agentID: string): Promise<SharedExample.Info[]>
  /** Inserts one and keeps only the newest `MAX_EXAMPLES` of the agent. */
  createExample(example: SharedExample.Info): Promise<SharedExample.Info>
  /** False when no example has that agent and id. */
  removeExample(agentID: string, exampleID: string): Promise<boolean>

  /** Removes every case, run and shared example belonging to a deleted agent. */
  removeForAgent(agentID: string): Promise<void>
  close(): Promise<void>
}

const caseOrder = (a: AgentTest.Case, b: AgentTest.Case) =>
  a.id.localeCompare(b.id) || a.createdAt.localeCompare(b.createdAt)

const runOrder = (a: AgentTest.Run, b: AgentTest.Run) =>
  b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)

/** In-memory adapter: tests and when nothing should be kept. */
export function memory(): Store {
  const cases = new Map<string, AgentTest.Case>()
  const runs = new Map<string, { agentID: string; run: AgentTest.Run }>()
  const examples = new Map<string, SharedExample.Info>()
  const clone = <T>(value: T): T => structuredClone(value)
  const examplesOf = (agentID: string) =>
    [...examples.values()].filter((example) => example.agentID === agentID).toSorted((a, b) => b.id.localeCompare(a.id))
  const caseKey = (agentID: string, caseID: string) => `${agentID}:${caseID}`
  const trimRuns = (caseID: string, keepLast: number) => {
    const keep = retainCount(keepLast)
    const forCase = [...runs.entries()]
      .filter(([, entry]) => entry.run.caseID === caseID)
      .toSorted((a, b) => runOrder(a[1].run, b[1].run))
    for (const [id] of forCase.slice(keep)) runs.delete(id)
  }
  return {
    listCases: async (agentID) =>
      [...cases.values()]
        .filter((record) => record.agentID === agentID)
        .toSorted(caseOrder)
        .map(clone),
    getCase: async (agentID, caseID) => {
      const found = cases.get(caseKey(agentID, caseID))
      return found ? clone(found) : undefined
    },
    async createCase(record) {
      cases.set(caseKey(record.agentID, record.id), clone(record))
      return clone(record)
    },
    async updateCase(record) {
      const key = caseKey(record.agentID, record.id)
      if (!cases.has(key)) return undefined
      cases.set(key, clone(record))
      return clone(record)
    },
    async removeCase(agentID, caseID) {
      const key = caseKey(agentID, caseID)
      if (!cases.has(key)) return false
      cases.delete(key)
      for (const [id, entry] of runs) if (entry.run.caseID === caseID) runs.delete(id)
      return true
    },
    async removeRun(agentID, runID) {
      if (runs.get(runID)?.agentID === agentID) runs.delete(runID)
    },
    listRuns: async (agentID, caseID) =>
      [...runs.values()]
        .filter((entry) => entry.agentID === agentID && entry.run.caseID === caseID)
        .map((entry) => clone(entry.run))
        .toSorted(runOrder),
    getRun: async (agentID, runID) => {
      const found = runs.get(runID)
      if (!found || found.agentID !== agentID) return undefined
      return clone(found.run)
    },
    async createRun(agentID, run, options = {}) {
      runs.set(run.id, { agentID, run: clone(run) })
      trimRuns(run.caseID, options.keepLast ?? DEFAULT_KEEP_LAST)
      return clone(runs.get(run.id)!.run)
    },
    async updateRun(agentID, run) {
      const found = runs.get(run.id)
      if (!found || found.agentID !== agentID || found.run.caseID !== run.caseID) return undefined
      found.run = clone(run)
      return clone(found.run)
    },
    listExamples: async (agentID) => examplesOf(agentID).map(clone),
    async createExample(example) {
      examples.set(example.id, clone(example))
      for (const old of examplesOf(example.agentID).slice(MAX_EXAMPLES)) examples.delete(old.id)
      return clone(example)
    },
    removeExample: async (agentID, exampleID) =>
      examples.get(exampleID)?.agentID === agentID && examples.delete(exampleID),
    async removeForAgent(agentID) {
      for (const example of examplesOf(agentID)) examples.delete(example.id)
      for (const [key, record] of cases) if (record.agentID === agentID) cases.delete(key)
      for (const [id, entry] of runs) if (entry.agentID === agentID) runs.delete(id)
    },
    close: async () => {},
  }
}
