export * as Id from "./id"

import { z } from "zod"

import { Identifier } from "./identifier"

/** Prefix of every ID kind the server makes. Every ID is a prefixed UUIDv7 from `create(kind)`. */
export const prefixes = {
  agent: "agt",
  policy: "pol",
  guardrail: "grd",
  skill: "skl",
  mcp: "mcp",
  prompt: "prm",
  file: "fil",
  run: "run",
  webhookEvent: "evt",
  effect: "eff",
  result: "res",
  wait: "wat",
  session: "session",
  permission: "per",
  input: "inp",
  rule: "rul",
  artifact: "art",
  process: "proc",
  toolbox: "tbx",
  toolboxTest: "tbt",
  user: "usr",
  toolboxReview: "tbr",
  changeRequest: "crq",
  changeReview: "chr",
  provider: "prv",
  connection: "con",
  memory: "mem",
  knowledgeBase: "knb",
  knowledgeDocument: "knd",
  trigger: "trg",
  score: "scr",
  sharedExample: "shx",
  agentTemplate: "atp",
  evaluation: "evl",
  agentKey: "aak",
  binding: "bnd",
  channel: "chn",
  channelAction: "cha",
  channelDelivery: "chd",
  pushConfig: "pnc",
  pushDelivery: "pnd",
  agentTest: "ats",
  agentTestRun: "atr",
  releaseReport: "rrp",
  pat: "pat",
  oauthGrant: "ogr",
  oauthClient: "ocl",
  oauthRequest: "oar",
  authToken: "atk",
  workspace: "wsp",
  project: "prj",
  team: "tem",
  agentGrant: "agr",
  workspaceInvite: "win",
  inbox: "ibx",
  accessRequest: "acr",
  promotion: "prm",
  jobRequest: "job",
  autonomyGrant: "aug",
  reversal: "rvs",
  directoryGroup: "dgr",
  externalAgent: "xag",
  hold: "hld",
  heldItem: "hit",
  deletion: "del",
} as const
export type Kind = keyof typeof prefixes

const UUID_V7 = "[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"

/** IDs of one kind: the prefix, `_`, then a lowercase UUIDv7. */
function schema(prefix: string) {
  return z.string().regex(new RegExp(`^${prefix}_${UUID_V7}$`), `Expected an ID starting with ${prefix}_`)
}

export const Agent = schema(prefixes.agent)
export const Hold = schema(prefixes.hold)
export const HeldItem = schema(prefixes.heldItem)
export const Policy = schema(prefixes.policy)
export const Guardrail = schema(prefixes.guardrail)
export const Skill = schema(prefixes.skill)
export const McpServer = schema(prefixes.mcp)
export const Prompt = schema(prefixes.prompt)
export const File = schema(prefixes.file)
export const Toolbox = schema(prefixes.toolbox)
export const ToolboxTest = schema(prefixes.toolboxTest)
export const User = schema(prefixes.user)
export const ToolboxReview = schema(prefixes.toolboxReview)
export const ChangeRequest = schema(prefixes.changeRequest)
export const ChangeReview = schema(prefixes.changeReview)
export const Provider = schema(prefixes.provider)
export const Connection = schema(prefixes.connection)
export const Memory = schema(prefixes.memory)
export const KnowledgeBase = schema(prefixes.knowledgeBase)
export const KnowledgeDocument = schema(prefixes.knowledgeDocument)
export const Trigger = schema(prefixes.trigger)
export const Score = schema(prefixes.score)
export const Evaluation = schema(prefixes.evaluation)
export const AgentKey = schema(prefixes.agentKey)
export const Binding = schema(prefixes.binding)
export const Channel = schema(prefixes.channel)
export const ChannelAction = schema(prefixes.channelAction)
export const AgentTest = schema(prefixes.agentTest)
export const SharedExample = schema(prefixes.sharedExample)
export const AgentTemplate = schema(prefixes.agentTemplate)
export const AgentTestRun = schema(prefixes.agentTestRun)
export const ReleaseReport = schema(prefixes.releaseReport)
export const Token = schema(prefixes.pat)
export const OAuthGrant = schema(prefixes.oauthGrant)
export const OAuthClient = schema(prefixes.oauthClient)
export const OAuthRequest = schema(prefixes.oauthRequest)
export const AuthToken = schema(prefixes.authToken)
export const Workspace = schema(prefixes.workspace)
export const Project = schema(prefixes.project)
export const Team = schema(prefixes.team)
export const AgentGrant = schema(prefixes.agentGrant)
export const WorkspaceInvite = schema(prefixes.workspaceInvite)
export const Inbox = schema(prefixes.inbox)
export const AccessRequest = schema(prefixes.accessRequest)
export const AutonomyGrant = schema(prefixes.autonomyGrant)
export const Reversal = schema(prefixes.reversal)
export const ExternalAgent = schema(prefixes.externalAgent)

export function create(kind: Kind) {
  return Identifier.ascending(prefixes[kind])
}

export function agent() {
  return create("agent")
}
