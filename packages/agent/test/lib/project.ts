import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "../../src/config"

/** A temporary working directory with an empty workspace folder. Use with `await using`. */
export async function tmpProject() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-"))
  await Bun.write(path.join(directory, "workspace", ".keep"), "")
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  return { directory, config, [Symbol.asyncDispose]: () => rm(directory, { recursive: true, force: true }) }
}
