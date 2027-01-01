export * as Client from "./client"

import { PlatformClient } from "./client/platform"
import { IdentityClient } from "./client/identity"
import { MemoryClient } from "./client/memory"
import { AgentClient } from "./client/agent"
import { PersonalAgentClient } from "./client/personal-agent"
import { AutomationClient } from "./client/automation"
import { ToolboxClient } from "./client/toolbox"
import { RegistryClient } from "./client/registry"
import { RunClient } from "./client/run"
import { TeamViewClient } from "./client/team-view"
import { ExternalAgentClient } from "./client/external-agent"
import { RetentionClient } from "./client/retention"
import { WorkspaceClient } from "./client/workspace"
import { ApprovalClient } from "./client/approval"
import { AutonomyClient } from "./client/autonomy"
import { ProjectClient } from "./client/project"
import { PromotionClient } from "./client/promotion"
import { ClientTransport } from "./client/transport"

export { Error, type ExportedFile, type Options } from "./client/transport"

/** A typed client for every route in Api. Validates what the server sends back. */
export function create(options: ClientTransport.Options = {}) {
  const transport = ClientTransport.create(options)
  const platform = PlatformClient.create(transport)
  const identity = IdentityClient.create(transport)
  const memory = MemoryClient.create(transport)
  const agent = AgentClient.create(transport)
  const personalAgent = PersonalAgentClient.create(transport)
  const automation = AutomationClient.create(transport)
  const toolbox = ToolboxClient.create(transport)
  const registry = RegistryClient.create(transport)
  const run = RunClient.create(transport)
  const workspace = WorkspaceClient.create(transport)
  const approval = ApprovalClient.create(transport)
  const autonomy = AutonomyClient.create(transport)
  const team = TeamViewClient.create(transport)
  const retention = RetentionClient.create(transport)

  return {
    health: platform.health,
    auth: identity.auth,
    token: identity.token,
    oauth: identity.oauth,
    oauthClient: identity.oauthClient,
    oauthMetadata: identity.oauthMetadata,
    user: identity.user,
    directorySync: identity.directorySync,
    workspace: workspace.workspace,
    team: workspace.team,
    runAs: identity.runAs,
    secret: identity.secret,
    keyring: identity.keyring,
    memory: memory.memory,
    agentMemory: memory.agentMemory,
    knowledge: memory.knowledge,
    agent: agent.agent,
    agentTest: agent.agentTest,
    agentTemplate: agent.agentTemplate,
    personalAgent: personalAgent.personalAgent,
    trigger: automation.trigger,
    agentKey: automation.agentKey,
    integration: automation.integration,
    channel: automation.channel,
    provider: platform.provider,
    catalog: toolbox.catalog,
    marketplace: toolbox.marketplace,
    toolbox: toolbox.toolbox,
    review: toolbox.review,
    approval: approval.approval,
    audit: platform.audit,
    registry: registry.registry,
    plugin: registry.plugin,
    usage: platform.usage,
    spend: platform.spend,
    settings: platform.settings,
    artifact: run.artifact,
    run: run.run,
    evaluationConsent: platform.evaluationConsent,
    search: platform.search,
    session: run.session,
    wait: run.wait,
    inbox: run.inbox,
    teamView: team.teamView,
    externalAgent: ExternalAgentClient.create(transport).externalAgent,
    retention: retention.retention,
    permission: run.permission,
    autonomy: autonomy.autonomy,
    portfolio: autonomy.portfolio,
    project: ProjectClient.create(transport),
    ...PromotionClient.create(transport),
  }
}
export type Client = ReturnType<typeof create>
