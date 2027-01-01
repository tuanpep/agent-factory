# Slack and Teams

People use an agent from Slack or Teams through a relay that speaks the signed channel protocol. Run one relay per
connection. The server decides who is heard: a sender an admin has not matched to an account gets nothing, and so does
a disabled account. Approvals follow the channel rules: Chat, or single-use approve-once and reject for the person's
own tool request.

## Set up a connection (admin)

1. In platform settings, add `slack.com` (Slack) or `smba.trafficmanager.net` (Teams) to `processing.services` with its
   location and `approved: true`. Without approval nothing is accepted or sent, whatever the processing mode. The relay's
   own host is a processing location of the channel like any other outbound URL.
2. `POST /api/channels` with `platform` (`slack` or `teams`), the agent, `workspaceID` (Slack team ID or Microsoft
   tenant ID), `outboundURL` (`https://<relay>/messages`) and two new random secrets of at least 32 characters.
3. `POST /api/channels/:channelID/senders` for each person: `senderID` is the Slack user ID (`U…`) or the Entra object
   ID of the Teams user; `userID` is their account here. Nothing is matched by email.
4. Start the relay with `bun run --cwd apps/server relay`.

| Variable                                                  | Meaning                          |
| --------------------------------------------------------- | -------------------------------- |
| `XONE_RELAY_PLATFORM`                                     | `slack` or `teams`               |
| `XONE_RELAY_SERVER_URL`                                   | The server's origin              |
| `XONE_RELAY_CHANNEL_ID`, `XONE_RELAY_WORKSPACE_ID`        | From the binding                 |
| `XONE_RELAY_INBOUND_SECRET`, `XONE_RELAY_OUTBOUND_SECRET` | The binding's two secrets        |
| `XONE_RELAY_STATE`                                        | SQLite file kept across restarts |
| `XONE_RELAY_PORT`                                         | Default 4100                     |
| `SLACK_SIGNING_SECRET`, `SLACK_BOT_TOKEN`                 | Slack                            |
| `TEAMS_APP_ID`, `TEAMS_APP_PASSWORD`                      | Teams, a single-tenant bot       |

The relay must be reachable over HTTPS by the platform. If the server reaches it on an internal address, add that host to
`egress.approvedInternalHosts`.

- **Slack:** point Event Subscriptions (`message.im`) and Interactivity at `https://<relay>/platform`; the bot needs
  `chat:write` and `im:history`. Only direct messages are heard.
- **Teams:** set the bot's messaging endpoint to `https://<relay>/platform`. Only personal chats of the tenant are heard.
  A personal chat has no threads: send `/new` to start another conversation.
