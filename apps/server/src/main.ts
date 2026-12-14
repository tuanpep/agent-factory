import { Config } from "@xone/agent/config"
import { McpTools } from "@xone/agent/tool/mcp"
import { Assistant } from "@xone/assistant/assistant"

import { Server } from "./server"

/** Continue orphaned runs from their checkpoint at startup. Set to false to close them as interrupted instead. */
const RESUME_ORPHANED_RUNS = true

const config = await Config.load({ env: process.env }).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
const mcp = await McpTools.connectAll(config.info.mcp)
const assistant = await Assistant.load(config, { tools: mcp.tools })
// Runs whose process died continue from their last checkpoint; those without one are closed as interrupted.
const recovered = assistant.engine.recover(undefined, { resume: RESUME_ORPHANED_RUNS })
const server = Server.listen(assistant, {
  port: config.port,
  // Local only unless told otherwise; the container sets XONE_HOST=0.0.0.0.
  hostname: process.env.XONE_HOST ?? "127.0.0.1",
  log: true,
})

console.log(`xone server on ${server.url} (model ${assistant.engine.model.id}, workspace ${config.workspaceDir})`)
if (recovered.interrupted.length) {
  console.log(`Marked ${recovered.interrupted.length} run(s) from a previous process as interrupted.`)
}
if (recovered.resumed.length) console.log(`Resumed ${recovered.resumed.length} run(s) from a previous process.`)

const shutdown = () => void mcp.close().finally(() => process.exit(0))
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
