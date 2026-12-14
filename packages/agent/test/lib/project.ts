import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "../../src/config"

/** A temporary project: xone.json and an empty workspace folder. Use with `await using`. */
export async function tmpProject(xone: object = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-"))
  await Bun.write(path.join(directory, "xone.json"), JSON.stringify(xone))
  await Bun.write(path.join(directory, "workspace", ".keep"), "")
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  return { directory, config, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}
