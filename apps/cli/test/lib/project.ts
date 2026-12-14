import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Permission } from "@xone/contracts/permission"
import { Assistant } from "@xone/expense/assistant"
import { Config } from "@xone/expense/config"
import { Rates } from "@xone/expense/rates"

/** A temporary project with one workspace file and an assistant on a scripted model. Use with `await using`. */
export async function tmpAssistant(script: ScriptedModel.Reply[], ruleset?: Permission.Ruleset) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-cli-"))
  await Bun.write(path.join(directory, "xone.json"), "{}")
  await Bun.write(path.join(directory, "workspace", "notes.txt"), "first line\nsecond line\n")
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  const scripted = ScriptedModel.create(script)
  const assistant = Assistant.create(config, {
    model: scripted.model satisfies Model.Info,
    store: Store.memory(),
    workspaceDir: path.join(directory, "workspace"),
    rates: Rates.fixture({ currencies: { USD: "US Dollar" }, quotes: {} }),
    ruleset,
  })
  return {
    assistant,
    requests: scripted.requests,
    [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }),
  }
}
