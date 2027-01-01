export * as TeamsRelay from "./teams"

import { Channel } from "@xone/contracts/channel"
import { z } from "zod"

import { Relay } from "./relay"

const OPENID_URL = "https://login.botframework.com/v1/.well-known/openidconfiguration"
const ISSUER = "https://api.botframework.com"
const SCOPE = "https://api.botframework.com/.default"
const SERVICE_ORIGIN = Channel.PLATFORM_URLS.teams!
const SKEW_SECONDS = 5 * 60

const Activity = z.object({
  type: z.literal("message"),
  id: z.string(),
  channelId: z.literal("msteams"),
  serviceUrl: z.url(),
  from: z.object({ aadObjectId: z.string() }),
  conversation: z.object({ id: z.string(), conversationType: z.literal("personal"), tenantId: z.string() }),
  text: z.string().optional(),
  value: z.object({ xoneActionID: z.string() }).optional(),
})

const Address = z.object({ serviceURL: z.string(), conversationID: z.string() })

const Header = z.object({ alg: z.literal("RS256"), kid: z.string() })
const Claims = z.object({
  iss: z.literal(ISSUER),
  aud: z.string(),
  exp: z.number(),
  nbf: z.number().optional(),
  serviceurl: z.string().optional(),
})
const Jwk = z.looseObject({ kid: z.string(), endorsements: z.array(z.string()).optional() })

/**
 * Microsoft Teams over the Bot Framework, with the bot's messaging endpoint pointed at the relay's `/platform`. Only
 * personal chats of one tenant are heard. A personal chat has no threads, so `/new` starts the next conversation.
 */
export function create(options: {
  appID: string
  appPassword: string
  tenantID: string
  /** Where replies may go. Only tests change it. */
  serviceOrigin?: string
  openIDURL?: string
  tokenURL?: string
  now?: () => number
}): Relay.Platform {
  const now = options.now ?? Date.now
  const serviceOrigin = options.serviceOrigin ?? SERVICE_ORIGIN
  let keys: z.infer<typeof Jwk>[] = []
  let token: { value: string; expires: number } | undefined

  async function signingKey(kid: string) {
    const known = keys.find((key) => key.kid === kid)
    if (known) return known
    const get = async (url: string) => (await fetch(url, { signal: AbortSignal.timeout(5000) })).json()
    const config = z.object({ jwks_uri: z.url() }).parse(await get(options.openIDURL ?? OPENID_URL))
    keys = z.object({ keys: z.array(Jwk) }).parse(await get(config.jwks_uri)).keys
    return keys.find((key) => key.kid === kid)
  }

  /** The claims of a Bot Framework token signed by one of its published keys for this app, or undefined. */
  async function verify(authorization: string | null, channelID: string) {
    const parts = authorization?.replace(/^Bearer /, "").split(".")
    if (parts?.length !== 3) return undefined
    const decode = (part: string) => Relay.json(Buffer.from(part, "base64url").toString())
    const header = Header.safeParse(decode(parts[0]!))
    const claims = Claims.safeParse(decode(parts[1]!))
    if (!header.success || !claims.success) return undefined
    const { aud, exp, nbf } = claims.data
    const seconds = now() / 1000
    if (aud !== options.appID || exp + SKEW_SECONDS < seconds || (nbf ?? 0) - SKEW_SECONDS > seconds) return undefined
    const jwk = await signingKey(header.data.kid)
    if (!jwk || !jwk.endorsements?.includes(channelID)) return undefined
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
    const key = await crypto.subtle.importKey("jwk", jwk as JsonWebKey, algorithm, false, ["verify"])
    const valid = await crypto.subtle.verify(
      algorithm,
      key,
      Buffer.from(parts[2]!, "base64url"),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    )
    return valid ? claims.data : undefined
  }

  async function accessToken() {
    if (token && token.expires > now()) return token.value
    const response = await fetch(
      options.tokenURL ?? `https://login.microsoftonline.com/${options.tenantID}/oauth2/v2.0/token`,
      {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: options.appID,
          client_secret: options.appPassword,
          scope: SCOPE,
        }),
        signal: AbortSignal.timeout(5000),
      },
    ).catch((cause: unknown) => {
      // Nothing was posted yet, so it may be sent again.
      throw new Relay.Refused("Could not reach the token endpoint", { cause })
    })
    if (!response.ok) throw new Relay.Refused(`The token endpoint answered ${response.status}`)
    const issued = z.object({ access_token: z.string(), expires_in: z.number() }).parse(await response.json())
    token = { value: issued.access_token, expires: now() + (issued.expires_in - 60) * 1000 }
    return token.value
  }

  return {
    async receive(headers, body, memory) {
      const raw = Relay.json(body)
      const claims = await verify(headers.get("authorization"), "msteams")
      if (!claims) return { kind: "refused" }
      const parsed = Activity.safeParse(raw)
      if (!parsed.success) return { kind: "ignore" }
      const { id, serviceUrl, from, conversation, value } = parsed.data
      // Replies carry the app's token, so they only ever go back to the service that signed for this request.
      if (claims.serviceurl !== serviceUrl || new URL(serviceUrl).origin !== serviceOrigin) return { kind: "refused" }
      if (conversation.tenantId !== options.tenantID) return { kind: "ignore" }
      const text = parsed.data.text?.trim()
      if (!value && text === "/new") {
        memory.set(conversation.id, String(now()))
        return { kind: "ignore" }
      }
      if (!value && !text) return { kind: "ignore" }
      const common = {
        workspaceID: conversation.tenantId,
        senderID: Relay.externalID(from.aadObjectId),
        threadID: Relay.externalID(`${conversation.id}#${memory.get(conversation.id) ?? 0}`),
        address: { serviceURL: serviceUrl, conversationID: conversation.id } satisfies z.infer<typeof Address>,
      }
      return {
        kind: "event",
        event: value
          ? {
              ...common,
              type: "action",
              actionID: value.xoneActionID,
              eventID: Relay.externalID(`a:${value.xoneActionID}:${from.aadObjectId}`),
            }
          : { ...common, type: "message", text: text!.slice(0, 8000), eventID: Relay.externalID(id) },
      }
    },
    async send(address, message) {
      const { serviceURL, conversationID } = Address.parse(address)
      const url = `${serviceURL.replace(/\/+$/, "")}/v3/conversations/${encodeURIComponent(conversationID)}/activities`
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${await accessToken()}` },
        body: JSON.stringify(activity(message)),
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      })
      if (response.status >= 400 && response.status < 500) throw new Relay.Refused(`Teams answered ${response.status}`)
      if (!response.ok) throw new Error(`Teams answered ${response.status}`)
      return { reference: z.object({ id: z.string() }).safeParse(await response.json()).data?.id ?? "" }
    },
  }
}

/** Plain text and rich text blocks, so nothing an agent wrote is read as markup. */
function activity(message: Channel.Message) {
  if (!message.actions) return { type: "message", textFormat: "plain", text: `${message.text}\n${message.link}` }
  const block = (text: string) => ({ type: "RichTextBlock", inlines: [{ type: "TextRun", text }] })
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          type: "AdaptiveCard",
          version: "1.4",
          body: [block(message.text), block(message.link)],
          actions: message.actions.map((action) => ({
            type: "Action.Submit",
            title: action.intent === "once" ? "Approve once" : "Reject",
            data: { xoneActionID: action.id },
          })),
        },
      },
    ],
  }
}
