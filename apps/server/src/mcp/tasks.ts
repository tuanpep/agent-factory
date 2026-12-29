export * as McpTasks from "./tasks"

import type { Engine } from "@xone/agent/engine"

/** Task states defined by the MCP tasks extension. */
export type Status = "working" | "input_required" | "completed" | "failed" | "cancelled"

/** One pollable task as MCP clients see it. The task ID is the run ID it follows. */
export interface Task {
  taskId: string
  status: Status
  ttl: number | null
  createdAt: string
  lastUpdatedAt: string
  pollInterval?: number
  statusMessage?: string
}

export interface NewTask {
  taskId: string
  sessionID?: string
  ttl?: number | null
  pollInterval?: number
  createdAt: string
}

interface Stored<Result> {
  task: Task
  sessionID?: string
  result?: Result
  timer?: ReturnType<typeof setTimeout>
}

/** How many tasks one `tasks/list` page holds, like the in-memory SDK store. */
const PAGE_SIZE = 10

export function isTerminal(status: Status) {
  return status === "completed" || status === "failed" || status === "cancelled"
}

/**
 * The MCP tasks utility: keeps one pollable task per engine run, bound to the MCP session that created it.
 * A task's ID is its run's ID, and cancelling it cancels the run. Expired tasks are dropped after their TTL.
 */
export function create<Result>(options: { engine: Engine; now?: () => number }) {
  const now = options.now ?? Date.now
  const tasks = new Map<string, Stored<Result>>()

  function visible(stored: Stored<Result>, sessionID: string | undefined) {
    return sessionID === undefined || stored.sessionID === undefined || stored.sessionID === sessionID
  }

  function lookup(taskId: string, sessionID?: string) {
    const stored = tasks.get(taskId)
    return stored && visible(stored, sessionID) ? stored : undefined
  }

  function clearTimer(stored: Stored<Result>) {
    if (!stored.timer) return
    clearTimeout(stored.timer)
    stored.timer = undefined
  }

  function schedule(taskId: string, stored: Stored<Result>) {
    clearTimer(stored)
    if (typeof stored.task.ttl !== "number" || stored.task.ttl <= 0) return
    const timer = setTimeout(() => {
      if (tasks.get(taskId) === stored) tasks.delete(taskId)
    }, stored.task.ttl)
    timer.unref?.()
    stored.timer = timer
  }

  function stamp(stored: Stored<Result>) {
    stored.task.lastUpdatedAt = new Date(now()).toISOString()
  }

  return {
    /** Stores a task for an already-started run. */
    create(input: NewTask): Task {
      if (tasks.has(input.taskId)) throw new Error(`Task with ID ${input.taskId} already exists`)
      const createdAt = new Date(now()).toISOString()
      const task: Task = {
        taskId: input.taskId,
        status: "working",
        ttl: input.ttl ?? null,
        createdAt: input.createdAt || createdAt,
        lastUpdatedAt: input.createdAt || createdAt,
        pollInterval: input.pollInterval ?? 1000,
      }
      const stored: Stored<Result> = { task, ...(input.sessionID === undefined ? {} : { sessionID: input.sessionID }) }
      tasks.set(input.taskId, stored)
      schedule(input.taskId, stored)
      return { ...task }
    },

    get(taskId: string, sessionID?: string): Task | undefined {
      const stored = lookup(taskId, sessionID)
      return stored ? { ...stored.task } : undefined
    },

    updateStatus(taskId: string, status: Status, statusMessage?: string, sessionID?: string) {
      const stored = lookup(taskId, sessionID)
      if (!stored) throw new Error(`Task with ID ${taskId} not found`)
      if (isTerminal(stored.task.status))
        throw new Error(
          `Cannot update task ${taskId} from terminal status '${stored.task.status}' to '${status}'. Terminal states (completed, failed, cancelled) cannot transition to other states.`,
        )
      if (status === "cancelled")
        void options.engine
          .cancelAnywhere(taskId)
          .catch((cause: unknown) => console.error("Cancelling an MCP task's run failed:", cause))
      stored.task.status = status
      if (statusMessage) stored.task.statusMessage = statusMessage
      stamp(stored)
      if (isTerminal(status)) schedule(taskId, stored)
    },

    storeResult(taskId: string, status: "completed" | "failed", result: Result, sessionID?: string) {
      const stored = lookup(taskId, sessionID)
      if (!stored) throw new Error(`Task with ID ${taskId} not found`)
      if (isTerminal(stored.task.status))
        throw new Error(
          `Cannot store result for task ${taskId} in terminal status '${stored.task.status}'. Task results can only be stored once.`,
        )
      stored.result = result
      stored.task.status = status
      stamp(stored)
      schedule(taskId, stored)
    },

    getResult(taskId: string, sessionID?: string): Result {
      const stored = lookup(taskId, sessionID)
      if (!stored) throw new Error(`Task with ID ${taskId} not found`)
      if (stored.result === undefined) throw new Error(`Task ${taskId} has no result stored`)
      return stored.result
    },

    list(cursor?: string, sessionID?: string): { tasks: Task[]; nextCursor?: string } {
      const ids = [...tasks.entries()].filter(([, stored]) => visible(stored, sessionID)).map(([id]) => id)
      let start = 0
      if (cursor) {
        const index = ids.indexOf(cursor)
        if (index < 0) throw new Error(`Invalid cursor: ${cursor}`)
        start = index + 1
      }
      const page = ids.slice(start, start + PAGE_SIZE)
      const listed = page.map((id) => ({ ...tasks.get(id)!.task }))
      const next = start + PAGE_SIZE < ids.length ? page.at(-1) : undefined
      return { tasks: listed, ...(next === undefined ? {} : { nextCursor: next }) }
    },
  }
}
