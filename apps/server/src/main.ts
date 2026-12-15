import { Config } from "@xone/agent/config"
import { Pack } from "@xone/agent/pack"
import { PostgresStore } from "@xone/agent/store/postgres"
import { McpTools } from "@xone/agent/tool/mcp"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Builder } from "@xone/builder/builder"
import { S3FileStore } from "@xone/builder/file-store/s3"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { Hosts } from "@xone/contracts/hosts"
import { Packs } from "@xone/tools/packs"
import { z } from "zod"

import { Lease } from "./lease"
import { Server } from "./server"

const config = await Config.load({ env: process.env }).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
const mcp = await McpTools.connectAll(config.info.mcp)
const runs = await PostgresStore.open(config.databaseURL).catch((cause: unknown) => {
  console.error("Cannot open PostgreSQL (XONE_DATABASE_URL). Start it with `docker compose up -d postgres`.", cause)
  process.exit(1)
})
const store = await PostgresAgentStore.open(config.databaseURL)
const registry = await PostgresRegistryStore.open(config.databaseURL)
// The MCP servers of xone.json, kept as one pack until they move into the registry.
const external = Pack.define({
  name: "mcp",
  description: "Tools of the connected MCP servers.",
  options: z.strictObject({}),
  tools: () => mcp.tools,
})
const app = await Builder.create(config, {
  runs,
  agents: store,
  registry,
  files: S3FileStore.open(config.files),
  env: process.env,
  packs: [...Packs.standard(config), ...(mcp.tools.length ? [external] : [])],
})
// Runs whose process died continue from their last checkpoint; those without one are closed as interrupted.
// A process that just died still holds its lease, so its runs are picked up by a later sweep.
const recovery = { resume: config.info.recovery.resume }
const recovered = await app.engine.recover(recovery)
// The lease is renewed on its own timer, not by the sweep below.
const stopLease = Lease.keep(app.engine, config.info.recovery.leaseSeconds * 1000)
const sweep = setInterval(
  async () => {
    const later = await app.engine.recover(recovery).catch((cause: unknown) => {
      console.error("Could not look for orphaned runs; trying again at the next sweep.", cause)
    })
    if (!later) return
    if (later.resumed.length) console.log(`Resumed ${later.resumed.length} run(s) from a dead process.`)
    if (later.interrupted.length)
      console.log(`Marked ${later.interrupted.length} run(s) from a dead process as interrupted.`)
  },
  (config.info.recovery.leaseSeconds * 1000) / 3,
)
const server = Server.listen(app, {
  port: config.port,
  // Local only unless told otherwise; the container sets XONE_HOST=0.0.0.0.
  hostname: process.env.XONE_HOST ?? "127.0.0.1",
  log: true,
  // The names a browser or a site proxy uses to reach this server; anything else is refused (DNS rebinding).
  allowedHosts: Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
})

console.log(`xone server on ${server.url} (model ${app.engine.model.id}, workspace ${config.workspaceDir})`)
if (recovered.interrupted.length) {
  console.log(`Marked ${recovered.interrupted.length} run(s) from a previous process as interrupted.`)
}
if (recovered.resumed.length) console.log(`Resumed ${recovered.resumed.length} run(s) from a previous process.`)

const shutdown = () => {
  stopLease()
  clearInterval(sweep)
  void Promise.all([mcp.close(), app.close(), runs.close(), store.close(), registry.close()]).finally(() =>
    process.exit(0),
  )
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
