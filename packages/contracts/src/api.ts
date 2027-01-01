export * as Api from "./api"

import { PlatformRoutes } from "./api/platform"
import { IdentityRoutes } from "./api/identity"
import { MemoryRoutes } from "./api/memory"
import { AgentRoutes } from "./api/agent"
import { PersonalAgentRoutes } from "./api/personal-agent"
import { AutomationRoutes } from "./api/automation"
import { ToolboxRoutes } from "./api/toolbox"
import { RegistryRoutes } from "./api/registry"
import { RunRoutes } from "./api/run"
import { WorkspaceRoutes } from "./api/workspace"
import { ApprovalRoutes } from "./api/approval"
import { AutonomyRoutes } from "./api/autonomy"
import { ProjectRoutes } from "./api/project"
import { DirectorySyncRoutes } from "./api/directory-sync"
import { TeamViewRoutes } from "./api/team-view"
import { ExternalAgentRoutes } from "./api/external-agent"
import { RetentionRoutes } from "./api/retention"
import { PromotionRoutes } from "./api/promotion"

export { SyncChange, SyncInput, SyncResult } from "./api/toolbox"

/**
 * Every route the server answers, grouped by domain. Server handlers and the client both read these,
 * so a path or a body shape is defined once. `stream` routes answer with server-sent events whose
 * `id` is the event's `seq` (absent for live-only events) and whose `data` is one `stream` value.
 */
export const routes = {
  health: PlatformRoutes.health,
  apiDocument: PlatformRoutes.apiDocument,
  auth: IdentityRoutes.auth,
  token: IdentityRoutes.token,
  oauth: IdentityRoutes.oauth,
  oauthClient: IdentityRoutes.oauthClient,
  oauthMetadata: IdentityRoutes.oauthMetadata,
  user: IdentityRoutes.user,
  directorySync: DirectorySyncRoutes.directorySync,
  scim: DirectorySyncRoutes.scim,
  workspace: WorkspaceRoutes.workspace,
  team: WorkspaceRoutes.team,
  runAs: IdentityRoutes.runAs,
  secret: IdentityRoutes.secret,
  keyring: IdentityRoutes.keyring,
  connection: IdentityRoutes.connection,
  memory: MemoryRoutes.memory,
  agentMemory: MemoryRoutes.agentMemory,
  knowledge: MemoryRoutes.knowledge,
  agent: AgentRoutes.agent,
  agentTest: AgentRoutes.agentTest,
  agentTemplate: AgentRoutes.agentTemplate,
  personalAgent: PersonalAgentRoutes.personalAgent,
  trigger: AutomationRoutes.trigger,
  agentKey: AutomationRoutes.agentKey,
  integration: AutomationRoutes.integration,
  channel: AutomationRoutes.channel,
  provider: PlatformRoutes.provider,
  catalog: ToolboxRoutes.catalog,
  marketplace: ToolboxRoutes.marketplace,
  toolbox: ToolboxRoutes.toolbox,
  review: ToolboxRoutes.review,
  approval: ApprovalRoutes.approval,
  promotion: PromotionRoutes.promotion,
  jobRequest: PromotionRoutes.jobRequest,
  audit: PlatformRoutes.audit,
  registry: RegistryRoutes.registry,
  plugin: RegistryRoutes.plugin,
  usage: PlatformRoutes.usage,
  spend: PlatformRoutes.spend,
  settings: PlatformRoutes.settings,
  artifact: RunRoutes.artifact,
  run: RunRoutes.run,
  mcp: PlatformRoutes.mcp,
  a2a: PlatformRoutes.a2a,
  evaluationConsent: PlatformRoutes.evaluationConsent,
  search: PlatformRoutes.search,
  session: RunRoutes.session,
  wait: RunRoutes.wait,
  inbox: RunRoutes.inbox,
  teamView: TeamViewRoutes.teamView,
  externalAgent: ExternalAgentRoutes.externalAgent,
  permission: RunRoutes.permission,
  autonomy: AutonomyRoutes.autonomy,
  portfolio: AutonomyRoutes.portfolio,
  project: ProjectRoutes.project,
  retention: RetentionRoutes.retention,
} as const

/** Carries an uploaded file's name, URI-encoded. */
export const FILE_NAME_HEADER = "X-File-Name"

/** The SSE event name every stream route uses. */
export const STREAM_EVENT = "event"

/** Fills `:param` segments of a route path. */
export function path(template: string, params: Record<string, string> = {}) {
  return template.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? ""))
}
