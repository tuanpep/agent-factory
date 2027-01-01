/** Runs one relay, for one channel binding. Every value comes from the environment. */
import { z } from "zod"

import { Relay } from "./relay"
import { SlackRelay } from "./slack"
import { TeamsRelay } from "./teams"

const Common = {
  XONE_RELAY_SERVER_URL: z.url(),
  XONE_RELAY_CHANNEL_ID: z.string().min(1),
  XONE_RELAY_WORKSPACE_ID: z.string().min(1),
  XONE_RELAY_INBOUND_SECRET: z.string().min(32),
  XONE_RELAY_OUTBOUND_SECRET: z.string().min(32),
  XONE_RELAY_STATE: z.string().min(1),
  XONE_RELAY_PORT: z.coerce.number().int().positive().default(4100),
}

const env = z
  .discriminatedUnion("XONE_RELAY_PLATFORM", [
    z.object({
      ...Common,
      XONE_RELAY_PLATFORM: z.literal("slack"),
      SLACK_SIGNING_SECRET: z.string().min(1),
      SLACK_BOT_TOKEN: z.string().min(1),
    }),
    z.object({
      ...Common,
      XONE_RELAY_PLATFORM: z.literal("teams"),
      TEAMS_APP_ID: z.string().min(1),
      TEAMS_APP_PASSWORD: z.string().min(1),
    }),
  ])
  .parse(process.env)

const relay = Relay.create({
  platform:
    env.XONE_RELAY_PLATFORM === "slack"
      ? SlackRelay.create({ signingSecret: env.SLACK_SIGNING_SECRET, botToken: env.SLACK_BOT_TOKEN })
      : TeamsRelay.create({
          appID: env.TEAMS_APP_ID,
          appPassword: env.TEAMS_APP_PASSWORD,
          // A Teams binding's workspace is its tenant.
          tenantID: env.XONE_RELAY_WORKSPACE_ID,
        }),
  serverURL: env.XONE_RELAY_SERVER_URL,
  channelID: env.XONE_RELAY_CHANNEL_ID,
  workspaceID: env.XONE_RELAY_WORKSPACE_ID,
  inboundSecret: env.XONE_RELAY_INBOUND_SECRET,
  outboundSecret: env.XONE_RELAY_OUTBOUND_SECRET,
  state: env.XONE_RELAY_STATE,
})

const server = Bun.serve({ port: env.XONE_RELAY_PORT, fetch: relay.fetch })
console.log(`${env.XONE_RELAY_PLATFORM} relay listening on port ${server.port}`)
