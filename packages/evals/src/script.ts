export * as Script from "./script"

import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import type { Store } from "@xone/agent/store"

/**
 * Runs an agent against a script and holds it to the script exactly: asking for more replies than scripted, or
 * leaving some unused, fails. `run` builds the engine with the given model and returns the outcome.
 */
export async function strict(script: ScriptedModel.Reply[], run: (model: Model.Info) => Promise<Store.Outcome>) {
  const expected = script.length
  const scripted = ScriptedModel.create([...script])
  const result = await run(scripted.model)
  const used = scripted.requests.length
  // The loop turns a script that ran out into a failed run, so count the requests instead of trusting the status.
  if (used > expected) throw new Error(`The agent asked for ${used} replies but the script has ${expected}`)
  if (used < expected) throw new Error(`The script has ${expected} replies but the agent used only ${used}`)
  return { result, requests: scripted.requests }
}
