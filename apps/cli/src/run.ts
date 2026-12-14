export * as Run from "./run"

import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import type { Assistant } from "@xone/expense/assistant"

import { Printer } from "./printer"

export interface Options {
  assistant: Assistant
  task: string
  agent?: string
  /** Continue this session: the run starts from the conversation so far. */
  sessionID?: string
  json: boolean
  /** Approve every permission request once. */
  yes: boolean
  color: boolean
  /** Where output goes: stdout in the app, a buffer in tests. */
  write: (text: string) => void
  /** Asks the person a question and returns the line they typed. Not used with `json`. */
  ask: (question: string) => Promise<string>
  /** Aborting cancels the run. */
  signal?: AbortSignal
}

/** Starts a run, prints its events as they arrive, answers its permission requests. Returns the exit code. */
export async function execute(options: Options): Promise<number> {
  const { engine } = options.assistant
  const printer = Printer.create({ color: options.color })
  const info = engine.start({ task: options.task, agent: options.agent, sessionID: options.sessionID })

  options.signal?.addEventListener("abort", () => engine.cancel(info.id), { once: true })

  const finished = Promise.withResolvers<Event.Of<"run.finished">>()
  const stop = engine.subscribe(info.id, 0, (event) => {
    options.write(options.json ? JSON.stringify(event) + "\n" : printer.render(event))
    if (event.type === "permission.asked") void decide(event.request)
    if (event.type === "run.finished") finished.resolve(event)
  })

  const result = await finished.promise
  stop()
  return result.status === "completed" ? 0 : 1

  async function decide(request: Permission.Request) {
    const answer = await choose(request)
    engine.permission.reply(request.id, answer.reply, answer.message)
  }

  async function choose(request: Permission.Request): Promise<Answer> {
    if (options.yes) return { reply: "once" }
    if (options.json) return { reply: "reject" }
    const resources = request.resources.length
      ? request.resources.join(", ")
      : Printer.shortArguments(request.arguments)
    const line = await options.ask(
      `${printer.paint("yellow", `Allow ${request.tool} on ${resources}?`)} [y]es once / [a]lways / [n]o (or type feedback) `,
    )
    return parseAnswer(line)
  }
}

export interface Answer {
  reply: Permission.Reply
  message?: string
}

/** y, a and n answer; any other text rejects and goes back to the model as feedback. Empty rejects. */
export function parseAnswer(line: string): Answer {
  const text = line.trim()
  const word = text.toLowerCase()
  if (word === "y" || word === "yes") return { reply: "once" }
  if (word === "a" || word === "always") return { reply: "always" }
  if (word === "" || word === "n" || word === "no") return { reply: "reject" }
  return { reply: "reject", message: text }
}

/** Replays a run's stored events through the same printer. */
export function replay(assistant: Assistant, runID: string, options: { json: boolean; color: boolean }) {
  const run = assistant.engine.store.get(runID)
  if (!run) return undefined
  const printer = Printer.create({ color: options.color })
  return assistant.engine.store
    .events(runID)
    .map((event) => (options.json ? JSON.stringify(event) + "\n" : printer.render(event)))
    .join("")
}

/**
 * A multi-turn conversation: one session, one run per line from `next`, until it returns `undefined` or `/exit`.
 * Returns the exit code of the last run.
 */
export async function chat(
  options: Omit<Options, "task" | "sessionID" | "signal"> & {
    next: () => Promise<string | undefined>
    /** Called as each turn starts; aborting the signal it returns cancels that turn. */
    turnSignal?: () => AbortSignal
  },
) {
  const session = options.assistant.engine.createSession({ agent: options.agent })
  const turn = async (code: number): Promise<number> => {
    const line = (await options.next())?.trim()
    if (line === undefined || line === "/exit") return code
    if (line === "") return turn(code)
    // Turns wait on each other, so a loop of awaits is the point here.
    return turn(
      await execute({
        ...options,
        task: line,
        agent: undefined,
        sessionID: session.id,
        signal: options.turnSignal?.(),
      }),
    )
  }
  return turn(0)
}
