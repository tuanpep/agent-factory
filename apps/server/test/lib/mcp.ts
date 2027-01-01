import type { Builder } from "@xone/builder/builder"

/** A new install starts with MCP serving off, so a test that uses the endpoint turns it on like an admin would. */
export async function enableMcp(app: Builder.Info) {
  const settings = app.settings.get()
  await app.settings.update({ ...settings, mcpServer: { ...settings.mcpServer, enabled: true } })
}
