export * as AgentRoutes from "./agent"

import { z } from "zod"

import { AccessRequest } from "../access-request"
import { Agent } from "../agent"
import { AgentDirectory } from "../agent-directory"
import { AgentGrant } from "../agent-grant"
import { AgentRecord } from "../agent-record"
import { AgentRegistry } from "../agent-registry"
import { Id } from "../id"
import { AgentPreview } from "../agent-preview"
import { AgentRelease } from "../agent-release"
import { AgentSpec } from "../agent-spec"
import { EvidencePack } from "../evidence-pack"
import { AgentSuggestion } from "../agent-suggestion"
import { AgentTemplate } from "../agent-template"
import { AgentTest } from "../agent-test"
import { Evaluation } from "../evaluation"
import { Manifest } from "../manifest"
import { PersonalAgent } from "../personal-agent"
import { Registry } from "../registry"
import { ReleaseApproval } from "../release-approval"
import { Score } from "../score"
import { SharedExample } from "../shared-example"

export const agent = {
  /** Runnable agents. `maintained=true` adds the ones the caller maintains that cannot run now. */
  list: {
    method: "GET",
    path: "/api/agents",
    query: z.object({ workspaceID: Id.Workspace.optional(), maintained: z.enum(["true"]).optional() }),
    response: z.array(Agent.Summary),
    public: true,
    tag: "Agents",
    summary: "List the agents you can run",
  },
  directory: {
    method: "GET",
    path: "/api/directory",
    query: z.object({ q: z.string().trim().max(200).optional() }),
    response: z.array(AgentDirectory.Card),
    tag: "Agents",
    summary: "List published agents you may use or that are listed for requests, with what each one reads and changes",
  },
  /** Ask to use a listed agent, or for a tool or knowledge base the agent needs. */
  requestAccess: {
    method: "POST",
    path: "/api/agents/:agentID/access-requests",
    body: AccessRequest.CreateInput,
    response: AccessRequest.Public,
  },
  /** The caller's own access requests. Never names a private toolbox. */
  accessRequests: {
    method: "GET",
    path: "/api/access-requests",
    response: z.array(AccessRequest.Public),
  },
  /** What the caller may do with personal agents, so an app can show or hide the actions. */
  personalRights: {
    method: "GET",
    path: "/api/personal-agents/rights",
    response: PersonalAgent.Rights,
  },
  /** The definition of someone's personal agent, for an admin. Every call is recorded in the configuration audit. */
  personalDefinition: {
    method: "GET",
    path: "/api/agents/:agentID/personal-definition",
    response: z.object({ spec: AgentSpec.Info, ownerID: Id.User }),
  },
  create: {
    method: "POST",
    path: "/api/agents",
    body: AgentSpec.Input.and(AgentRecord.CreateFields),
    response: AgentSpec.Info,
  },
  get: {
    method: "GET",
    path: "/api/agents/:agentID",
    response: AgentSpec.Detail.extend({ effective: Agent.Effective.optional() }),
    public: true,
    tag: "Agents",
    summary: "Read one agent",
  },
  update: { method: "PUT", path: "/api/agents/:agentID", body: AgentSpec.UpdateInput, response: AgentSpec.Info },
  /** Proposes a spec, tools and test cases from a description, limited to what the caller can use. Saves nothing. */
  suggest: {
    method: "POST",
    path: "/api/agents/suggest",
    body: AgentSuggestion.Input,
    response: AgentSuggestion.Info,
  },
  /** Creates an agent that has no published version, using only resources the caller can use. */
  createDraft: {
    method: "POST",
    path: "/api/agents/drafts",
    body: AgentSpec.Input.and(AgentRecord.CreateFields),
    response: AgentSpec.Info,
  },
  draft: { method: "GET", path: "/api/agents/:agentID/draft", response: AgentSpec.Draft },
  preview: {
    method: "GET",
    path: "/api/agents/:agentID/preview",
    query: AgentPreview.Query,
    response: AgentPreview.Info,
  },
  saveDraft: {
    method: "PUT",
    path: "/api/agents/:agentID/draft",
    body: AgentSpec.SaveDraftInput,
    response: AgentSpec.Draft,
  },
  publish: {
    method: "POST",
    path: "/api/agents/:agentID/versions",
    body: AgentSpec.PublishInput,
    response: AgentSpec.Version,
  },
  promote: {
    method: "PUT",
    path: "/api/agents/:agentID/labels/:label",
    body: AgentSpec.PromoteInput,
    response: AgentSpec.LabelTarget,
  },
  releasePolicy: { method: "GET", path: "/api/agents/:agentID/release-policy", response: AgentRelease.PolicyInfo },
  setReleasePolicy: {
    method: "PUT",
    path: "/api/agents/:agentID/release-policy",
    body: AgentRelease.Policy,
    response: AgentRelease.PolicyInfo,
  },
  removeReleasePolicy: { method: "DELETE", path: "/api/agents/:agentID/release-policy" },
  /** Runs every saved case against the label's current version and the candidate, and stores the comparison. */
  compareReleases: {
    method: "POST",
    path: "/api/agents/:agentID/release-reports",
    body: AgentRelease.CompareInput,
    response: AgentRelease.Report,
  },
  releaseReports: {
    method: "GET",
    path: "/api/agents/:agentID/release-reports",
    response: z.array(AgentRelease.Report),
  },
  releaseHistory: {
    method: "GET",
    path: "/api/agents/:agentID/release-history",
    response: z.array(AgentRelease.Movement),
  },
  versions: {
    method: "GET",
    path: "/api/agents/:agentID/versions",
    response: z.array(AgentSpec.VersionSummary),
  },
  version: {
    method: "GET",
    path: "/api/agents/:agentID/versions/:version",
    response: AgentSpec.Version,
  },
  /** One file that shows why a version was allowed to run. */
  evidence: {
    method: "GET",
    path: "/api/agents/:agentID/versions/:version/evidence",
    response: EvidencePack.Info,
  },
  diff: {
    method: "GET",
    path: "/api/agents/:agentID/versions/:from/diff/:to",
    response: Registry.Diff,
  },
  deprecate: {
    method: "POST",
    path: "/api/agents/:agentID/versions/:version/deprecate",
    response: AgentSpec.Version,
  },
  maintainers: {
    method: "PUT",
    path: "/api/agents/:agentID/maintainers",
    body: AgentSpec.MaintainersInput,
    response: AgentSpec.Detail,
  },
  changes: {
    method: "GET",
    path: "/api/agents/:agentID/changes",
    query: AgentSpec.ChangeListQuery,
    response: z.array(AgentSpec.ChangeRequest),
  },
  openChange: {
    method: "POST",
    path: "/api/agents/:agentID/changes",
    body: AgentSpec.OpenChangeInput,
    response: AgentSpec.ChangeRequest,
  },
  change: {
    method: "GET",
    path: "/api/agents/:agentID/changes/:changeID",
    response: AgentSpec.ChangeRequest,
  },
  updateChange: {
    method: "PUT",
    path: "/api/agents/:agentID/changes/:changeID",
    body: AgentSpec.UpdateChangeInput,
    response: AgentSpec.ChangeRequest,
  },
  submitChange: {
    method: "POST",
    path: "/api/agents/:agentID/changes/:changeID/submit",
    body: AgentSpec.ChangeSubmitInput,
    response: AgentSpec.ChangeRequest,
  },
  approveChange: {
    method: "POST",
    path: "/api/agents/:agentID/changes/:changeID/approve",
    body: AgentSpec.ChangeDecideInput,
    response: AgentSpec.ChangeRequest,
  },
  rejectChange: {
    method: "POST",
    path: "/api/agents/:agentID/changes/:changeID/reject",
    body: AgentSpec.ChangeDecideInput,
    response: AgentSpec.ChangeRequest,
  },
  rebaseChange: {
    method: "POST",
    path: "/api/agents/:agentID/changes/:changeID/rebase",
    body: AgentSpec.ChangeRebaseInput,
    response: AgentSpec.ChangeRequest,
  },
  remove: { method: "DELETE", path: "/api/agents/:agentID" },
  /** Every stored definition, those that cannot run included. `list` answers with the runnable ones only. */
  specs: {
    method: "GET",
    path: "/api/agent-specs",
    query: z.object({ workspaceID: Id.Workspace.optional() }),
    response: z.array(AgentSpec.Detail),
  },
  /** Scores recorded for this agent's runs, oldest first. Non-admins see runs they may manage. */
  scores: { method: "GET", path: "/api/agents/:agentID/scores", response: z.array(Score.Info) },
  /** Run a configured scorer over chosen past runs, within a cost limit. Maintainers and admins. */
  scoreRuns: {
    method: "POST",
    path: "/api/agents/:agentID/scores/runs",
    body: Score.RunsInput,
    response: Score.RunsResult,
  },
  /** Human labels on this agent's scores. Non-admins see labels on runs they may manage. */
  scoreLabels: { method: "GET", path: "/api/agents/:agentID/score-labels", response: z.array(Score.Label) },
  evaluations: { method: "GET", path: "/api/agents/:agentID/evaluations", response: z.array(Evaluation.Report) },
  /** Export an agent manifest; `version` omitted exports the current draft, and `lock=true` includes resolved pins. */
  export: {
    method: "GET",
    path: "/api/agents/:agentID/export",
    query: Manifest.AgentExportQuery,
    response: Manifest.AgentInfo,
  },
  /** Import an agent manifest as a draft; never publishes or moves a label. */
  import: {
    method: "POST",
    path: "/api/agents/import",
    body: Manifest.AgentImportInput,
    response: AgentSpec.Info,
  },
  /** Governance record stored beside the agent. */
  record: {
    method: "GET",
    path: "/api/agents/:agentID/record",
    response: AgentRecord.Info,
  },
  /** Change owner, backup or purpose without creating a version. */
  updateRecord: {
    method: "PUT",
    path: "/api/agents/:agentID/record",
    body: AgentRecord.UpdateInput,
    response: AgentRecord.Info,
  },
  /** Choose whether the agent acts as the person or as itself. */
  actsAsRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/acts-as",
    body: AgentRecord.ActsAsInput,
    response: AgentRecord.Info,
  },
  /** Confirm the owner. Admins only. */
  confirmRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/confirm",
    body: AgentRecord.ConfirmInput,
    response: AgentRecord.Info,
  },
  /** Set the risk tier. Tightening applies at once; loosening waits for the next release. */
  tierRecord: {
    method: "PUT",
    path: "/api/agents/:agentID/record/tier",
    body: AgentRecord.TierInput,
    response: AgentRecord.Info,
  },
  /** Agents whose calls would change under their tier and the launch write rule. */
  tierObserve: {
    method: "GET",
    path: "/api/agent-tiers",
    response: z.array(AgentRecord.TierReport),
  },
  /** Shared agent and toolbox versions that enforcing separation of duties would stop. */
  releaseObserve: {
    method: "GET",
    path: "/api/governance/releases",
    response: ReleaseApproval.Observation,
  },
  /** Every agent record, for admins. */
  records: {
    method: "GET",
    path: "/api/agent-records",
    response: z.array(AgentRecord.Info),
  },
  /** Every agent with owner, status, spend and where it can be reached, for admins. */
  registry: { method: "GET", path: "/api/agent-registry", response: AgentRegistry.Report },
  /** Switch the MCP or A2A endpoint of one agent on or off. Admins only. */
  exposureRecord: {
    method: "PUT",
    path: "/api/agents/:agentID/record/exposure",
    body: AgentRecord.ExposureInput,
    response: AgentRecord.Info,
  },
  /** Active people who may be an owner or backup. */
  recordPeople: {
    method: "GET",
    path: "/api/agent-record-people",
    response: z.array(AgentRecord.Person),
  },
  /** Stop new runs. Runs already going finish. */
  pauseRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/pause",
    body: AgentRecord.LifecycleInput,
    response: AgentRecord.Info,
  },
  /** Let a paused agent start again. */
  resumeRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/resume",
    body: AgentRecord.LifecycleInput,
    response: AgentRecord.Info,
  },
  /** Stop new runs and runs already going, before their next step. */
  suspendRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/suspend",
    body: AgentRecord.LifecycleInput,
    response: AgentRecord.Info,
  },
  /** Let a suspended agent start again. */
  liftRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/lift",
    body: AgentRecord.LifecycleInput,
    response: AgentRecord.Info,
  },
  /** End the agent for good. The record stays. */
  shutdownRecord: {
    method: "POST",
    path: "/api/agents/:agentID/record/shutdown",
    body: AgentRecord.ShutdownInput,
    response: AgentRecord.Info,
  },
  /** Plan, change or cancel who takes the agent over and when. */
  handOverRecord: {
    method: "PUT",
    path: "/api/agents/:agentID/record/handover",
    body: AgentRecord.HandOverInput,
    response: AgentRecord.Info,
  },
  /** Who may run this agent. Admins only. */
  grants: {
    method: "GET",
    path: "/api/agents/:agentID/grants",
    response: z.array(AgentGrant.Info),
  },
  /** Let everyone, a team or a person run this agent. This does not let them edit it. */
  grant: {
    method: "POST",
    path: "/api/agents/:agentID/grants",
    body: AgentGrant.Input,
    response: AgentGrant.Info,
  },
  /** Remove one grant. */
  revokeGrant: {
    method: "DELETE",
    path: "/api/agents/:agentID/grants/:grantID",
  },
} as const

/** Approved examples a builder starts a new agent from. */
export const agentTemplate = {
  list: { method: "GET", path: "/api/agent-templates", response: z.array(AgentTemplate.Info) },
  create: {
    method: "POST",
    path: "/api/agent-templates",
    body: AgentTemplate.CreateInput,
    response: AgentTemplate.Info,
  },
  remove: { method: "DELETE", path: "/api/agent-templates/:templateID" },
  /** A new draft agent with its own ID, owner and record. Nothing is published. */
  draft: {
    method: "POST",
    path: "/api/agent-templates/:templateID/draft",
    body: AgentTemplate.DraftInput,
    response: AgentSpec.Info,
  },
} as const

export const agentTest = {
  /** Examples people chose to share from a rated answer, each with a draft case. Nothing is saved as a test. */
  examples: { method: "GET", path: "/api/agents/:agentID/shared-examples", response: z.array(SharedExample.Draft) },
  removeExample: { method: "DELETE", path: "/api/agents/:agentID/shared-examples/:exampleID" },
  /** Draft cases from the agent's prompt and knowledge. Nothing is saved. */
  generate: {
    method: "POST",
    path: "/api/agents/:agentID/tests/generate",
    body: AgentTest.GenerateInput,
    response: AgentTest.Drafts,
  },
  list: { method: "GET", path: "/api/agents/:agentID/tests", response: z.array(AgentTest.Case) },
  create: {
    method: "POST",
    path: "/api/agents/:agentID/tests",
    body: AgentTest.CaseInput,
    response: AgentTest.Case,
  },
  get: {
    method: "GET",
    path: "/api/agents/:agentID/tests/:testID",
    response: AgentTest.Case,
  },
  update: {
    method: "PUT",
    path: "/api/agents/:agentID/tests/:testID",
    body: AgentTest.CaseInput,
    response: AgentTest.Case,
  },
  remove: { method: "DELETE", path: "/api/agents/:agentID/tests/:testID" },
  /** Run a saved case against a candidate resolution without publishing or moving labels. */
  run: {
    method: "POST",
    path: "/api/agents/:agentID/tests/run",
    body: AgentTest.RunInput,
    response: AgentTest.Run,
  },
  runs: {
    method: "GET",
    path: "/api/agents/:agentID/tests/:testID/runs",
    response: z.array(AgentTest.Run),
  },
  getRun: {
    method: "GET",
    path: "/api/agents/:agentID/test-runs/:runID",
    response: AgentTest.Run,
  },
} as const
