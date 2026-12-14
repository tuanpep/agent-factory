export * as Args from "./args"

export type Command = "agents" | "run" | "chat" | "runs" | "events" | "help"

export interface Parsed {
  command: Command
  agent?: string
  json: boolean
  yes: boolean
  /** Words after the command: the task, or a run ID. */
  positional: string[]
}

export type Result = { ok: true; value: Parsed } | { ok: false; error: string }

export const USAGE = `Usage:
  xone agents                                 List agents
  xone run [--agent name] [--json] [--yes] "task"   Run an agent on a task
  xone chat [--agent name] [--yes]            Multi-turn conversation in one session
  xone runs                                   Recent runs
  xone events <runID> [--json]                Replay a run's stored events

Flags:
  --agent, -a <name>   Agent to run (default: the configured default)
  --json               One JSON event per line; never prompts
  --yes, -y            Approve every permission request once`

const COMMANDS: readonly string[] = ["agents", "run", "chat", "runs", "events", "help"]

/** Parses argv (without the runtime and script). Hand-rolled: the surface is four commands and three flags. */
export function parse(argv: string[]): Result {
  const [first, ...rest] = argv
  if (first === undefined || first === "--help" || first === "-h") return ok({ command: "help" })
  if (!COMMANDS.includes(first)) return { ok: false, error: `Unknown command '${first}'` }
  const command = first as Command

  const flags = rest.reduce<{ agent?: string; json: boolean; yes: boolean; positional: string[]; error?: string }>(
    (state, word, index) => {
      if (state.error) return state
      if (word === "--json") return { ...state, json: true }
      if (word === "--yes" || word === "-y") return { ...state, yes: true }
      if (word === "--agent" || word === "-a") {
        const value = rest[index + 1]
        return value === undefined || value.startsWith("-")
          ? { ...state, error: `${word} needs an agent name` }
          : { ...state, agent: value }
      }
      if (word.startsWith("--agent=")) return { ...state, agent: word.slice("--agent=".length) }
      if (index > 0 && (rest[index - 1] === "--agent" || rest[index - 1] === "-a")) return state
      if (word.startsWith("-") && word.length > 1) return { ...state, error: `Unknown flag '${word}'` }
      return { ...state, positional: [...state.positional, word] }
    },
    { json: false, yes: false, positional: [] },
  )
  if (flags.error) return { ok: false, error: flags.error }

  if (command === "run" && flags.positional.length === 0) return { ok: false, error: "run needs a task" }
  if (command === "events" && flags.positional.length !== 1) return { ok: false, error: "events needs one run ID" }
  return ok({ command, agent: flags.agent, json: flags.json, yes: flags.yes, positional: flags.positional })
}

function ok(partial: Partial<Parsed> & { command: Command }): Result {
  return { ok: true, value: { json: false, yes: false, positional: [], ...partial } }
}
