export * as Toolboxes from "./toolboxes"

import { AsyncLocalStorage } from "node:async_hooks"
import { isIP } from "node:net"
import { Redact } from "@xone/agent/redact"
import { AgentSpec } from "@xone/agent/agent-spec"
import { Input } from "@xone/agent/input"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Tool } from "@xone/agent/tool"
import { McpApp } from "@xone/contracts/mcp-app"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Catalog } from "@xone/contracts/catalog"
import { Id } from "@xone/contracts/id"
import type { OpenApi as OpenApiContract } from "@xone/contracts/openapi"
import type { Permission } from "@xone/contracts/permission"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { Egress } from "@xone/tools/egress"
import { Composite } from "@xone/tools/composite"
import { HttpOperation } from "@xone/tools/http-operation"
import { Native } from "@xone/tools/native"
import { z } from "zod"
import { Access } from "./access"
import { AuditReport } from "./audit"
import { FileStore } from "./file-store"
import { Governance } from "./governance"
import { ReleaseApproval } from "./release-approval"
import type { ReleaseRule } from "./release-rule"
import { Hash } from "./hash"
import { KnowledgeBases } from "./knowledge-bases"
import { McpServers } from "./mcp-servers"
import { MemoryStore } from "./memory-store"
import { Secrets } from "./secrets"
import { ToolboxChanges } from "./toolbox-changes"
import { ToolboxChecks } from "./toolbox-checks"
import { ToolboxOpenApi } from "./toolbox-openapi"
import { ToolboxSemver } from "./toolbox-semver"
import { ToolboxStore } from "./toolbox-store"
import type { Builder } from "./builder"
import type { Connections } from "./connections"
import { inUse, message, redactText, zodErrors } from "./domains/shared"

/** Everything toolboxes need from the Builder. Functions are read at call time, so settings and agents stay live. */
export interface Input {
  options: Pick<
    Builder.Options,
    "apps" | "toolboxes" | "confirmationTtlMs" | "files" | "lifecycleAudit" | "native" | "runs" | "userName"
  >
  settings: () => Settings.Info
  /** Separation of duties on toolbox reviews and publishing. */
  releaseRule: Pick<ReleaseRule.Service, "enforced" | "requireSecondPerson">
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
  /** Agents that name a toolbox, or a release that pins it. */
  agents: () => Iterable<AgentSpecContract.Info>
  releaseUsersOf: (id: string) => { name: string }[]
  isPersonal?: (agentID: string) => boolean
  /** A run from before its agent was shared, which no audit trail shows. */
  isSealed?: (run: { agentID: string; userID?: string; createdAt?: string }) => boolean
  ceiling: () => { policy: Permission.Ruleset }
  refresh: () => void
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  mcp: ReturnType<typeof McpServers.pool>
  secrets: Secrets.Scoped
  /** Loads a user's stored secret again when it changed, before its value is sent. */
  syncSecret: (ownerID: string | null, name: string) => Promise<void>
  effectiveEnvFallback: (ownerID: string | null, envFallback: boolean) => boolean
  redactionValues: () => string[]
  guardrailSecrets: Map<string, string>
  runSecrets: Map<string, string[]>
  sessionScoped: AsyncLocalStorage<{ runID: string }>
  memoryStore: MemoryStore.Store
  turnStartedAt: (runID: string) => Promise<string | undefined>
  knowledge: Pick<Awaited<ReturnType<typeof KnowledgeBases.create>>, "toolStore">
  approvedInternalHosts: () => readonly string[]
  /** Passed to the egress policy of every tool request. */
  gate: (url: URL) => void
  connections: Pick<
    Awaited<ReturnType<typeof Connections.create>>,
    | "connectionRecords"
    | "removeToolboxConnections"
    | "refreshConnections"
    | "connectionValue"
    | "resolveAuthValue"
    | "pickConnection"
    | "connectable"
    | "connectionState"
  >
  /** Workspace that owns a toolbox, for workspace secret resolution. */
  workspaceOf?: (toolboxID: string) => string | undefined
  /** Hide a toolbox the caller cannot see because it belongs to another workspace. */
  hidden?: (toolboxID: string, actor: Auth.Actor) => boolean
  /** Called after a toolbox is stored so it is placed in a workspace. */
  placed?: (toolboxID: string, actor: Auth.Actor | undefined) => Promise<void>
  /** Throws when the caller may not create a toolbox in the target workspace. */
  authorizeCreate?: (actor: Auth.Actor) => void
  /** Throws when the caller's workspace role forbids changing this toolbox or proposing changes to it. */
  authorizeWrite?: (toolboxID: string, actor: Auth.Actor) => void
  /** Extra readers granted by an approved access request. */
  grantedRead?: (toolboxID: string, userID: string) => boolean
}

const BUMP_RANK: Record<Toolbox.Bump, number> = { patch: 0, minor: 1, major: 2 }

function higherBump(computed: Toolbox.Bump, requested: Toolbox.Bump | undefined): Toolbox.Bump {
  if (!requested) return computed
  return BUMP_RANK[requested] > BUMP_RANK[computed] ? requested : computed
}

function bumpSemver(semver: Toolbox.SemVer, bump: Toolbox.Bump): Toolbox.SemVer {
  const [major, minor, patch] = semver.split(".").map(Number) as [number, number, number]
  if (bump === "major") return `${major + 1}.0.0`
  if (bump === "minor") return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/** Whether a URL is a public http(s) destination or an internal host the operator explicitly approved. */
function allowedEndpoint(value: string, approved: readonly string[]) {
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return false
    const host = url.hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "")
      .toLowerCase()
    const allowedInternal = approved.some((pattern) => Egress.matches(pattern, host))
    if (host === "localhost" || host.endsWith(".localhost")) return allowedInternal
    return !(isIP(host) !== 0 && Egress.blocked(host)) || allowedInternal
  } catch {
    return false
  }
}

function filterCatalogTools(tools: Catalog.Tool[], query: Catalog.Query) {
  const category = query.category
  const tokens = (query.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!category && !tokens.length) return tools
  return tools.filter((tool) => {
    if (category && tool.category !== category) return false
    if (!tokens.length) return true
    const source = tool.source
    const names = [source.toolboxName, source.sourceID]
    const haystack = [tool.name, tool.description, tool.category, ...names].join(" ").toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

function annotationsFor(operation: Toolbox.HttpOperation): Record<string, unknown> {
  return {
    ...(operation.title === undefined ? {} : { title: operation.title }),
    readOnlyHint: operation.risk === "read",
    destructiveHint: operation.risk === "destructive",
    idempotentHint: operation.idempotent === true,
    openWorldHint: true,
  }
}

export interface CompileContext {
  toolboxID?: string
  toolboxVersion?: number
  ownerID?: string | null
  envFallback?: boolean
  authModes?: Record<string, AgentSpecContract.AuthMode>
  /** Explicit resolving user for toolbox tests, instead of looking up the active run. */
  userID?: string | null
  /** The run choosing a connection. Absent outside a call, where `agentID` names the agent instead. */
  runID?: string
  /** The agent whose own connection a preview or call should use. */
  agentID?: string
}

interface RedactionScope {
  toolboxID?: string
  /** Personal connection owners whose values are included; shared connections of the toolbox are always included. */
  users?: (string | null | undefined)[]
}

export async function create(deps: Input) {
  const { options, releaseUsersOf, refresh, serialize, mcp, secrets, effectiveEnvFallback, redactionValues } = deps
  const { guardrailSecrets, runSecrets, sessionScoped, memoryStore, turnStartedAt, knowledge } = deps
  const { approvedInternalHosts, gate, ceiling, syncSecret, workspaceOf, hidden, placed } = deps
  const { connectionRecords, refreshConnections, connectionValue, resolveAuthValue } = deps.connections
  const { pickConnection, connectable, connectionState, removeToolboxConnections } = deps.connections

  const toolboxStore = options.toolboxes ?? ToolboxStore.memory()
  const toolboxState = await toolboxStore.load()
  const toolboxHeads = new Map(toolboxState.heads.map((head) => [head.id, head]))
  const toolboxMaintainers = new Map<string, string[]>()
  for (const record of toolboxState.maintainers ?? []) {
    const list = toolboxMaintainers.get(record.toolboxID) ?? []
    list.push(record.userID)
    toolboxMaintainers.set(record.toolboxID, list)
  }
  const toolboxVersions = new Map<string, ToolboxStore.VersionRecord[]>()
  const toolboxSnapshots = new Map<string, ToolboxStore.SnapshotRecord[]>()
  const toolboxTests = [...toolboxState.tests]
  const toolboxReviews = new Map<string, ToolboxReview.Record[]>()
  for (const review of toolboxState.reviews ?? []) {
    const list = toolboxReviews.get(review.toolboxID) ?? []
    list.push(review)
    toolboxReviews.set(review.toolboxID, list)
  }
  const toolboxChangeRequests = new Map<string, ToolboxStore.ChangeRequestRecord>()
  for (const change of toolboxState.changeRequests ?? []) toolboxChangeRequests.set(change.id, change)
  const confirmationTtlMs = options.confirmationTtlMs ?? 5 * 60_000
  const confirmations = new Map<string, { binding: string; expiresAt: number }>()
  const lifecycleAudit: AuditReport.LifecycleEntry[] = []
  const snapshotKey = (id: string, version: number) => `${id}:${version}`
  for (const version of toolboxState.versions) {
    const list = toolboxVersions.get(version.id) ?? []
    list.push(version)
    list.sort((a, b) => a.version - b.version)
    toolboxVersions.set(version.id, list)
  }
  for (const snapshot of toolboxState.snapshots) {
    const key = snapshotKey(snapshot.toolboxID, snapshot.version)
    toolboxSnapshots.set(key, [...(toolboxSnapshots.get(key) ?? []), snapshot])
  }

  function versionsOf(id: string) {
    return toolboxVersions.get(id) ?? []
  }

  /** Replaces the cached toolbox state with what the store holds, after another writer changed it. */
  async function reloadToolboxState() {
    applyState(await toolboxStore.load())
    refresh()
  }

  /**
   * Reads the stored toolboxes and connects the MCP sources this process has not seen; the returned function swaps
   * them in. Existing connections stay, so calls in progress are not cut.
   */
  async function prepareReload() {
    const fresh = await toolboxStore.load()
    const known = mcpTargets([...toolboxHeads.values()], [...toolboxVersions.values()].flat())
    const stored = mcpTargets(fresh.heads, fresh.versions)
    await Promise.all([...stored].flatMap(([key, target]) => (known.has(key) ? [] : [mcp.start(target)])))
    return () => {
      applyState(fresh)
      for (const key of known.keys()) if (!stored.has(key)) void mcp.close(key)
    }
  }

  /** An imported draft that nobody has tested, synced or published yet. Nothing here connects to it. */
  function isHeld(version: ToolboxStore.VersionRecord | undefined) {
    return version?.held === true && version.status === "draft"
  }

  function mcpTargets(heads: ToolboxStore.HeadRecord[], versions: ToolboxStore.VersionRecord[]) {
    const active = new Set(heads.flatMap((head) => (head.deletedAt ? [] : [head.id])))
    const appsOf = new Map(heads.map((head) => [head.id, head.apps]))
    return new Map(
      versions.flatMap((version) => {
        const found = active.has(version.id) && !isHeld(version) ? mcpSourceOf(version.spec) : undefined
        if (!found) return []
        const target = mcpTargetOf(
          version.spec,
          found.source,
          { ...version, apps: appsOf.get(version.id) },
          version.version,
        )
        return [[target.id, target] as const]
      }),
    )
  }

  function applyState(fresh: ToolboxStore.State) {
    toolboxHeads.clear()
    for (const head of fresh.heads) toolboxHeads.set(head.id, head)
    toolboxMaintainers.clear()
    for (const record of fresh.maintainers ?? []) {
      const list = toolboxMaintainers.get(record.toolboxID) ?? []
      list.push(record.userID)
      toolboxMaintainers.set(record.toolboxID, list)
    }
    toolboxVersions.clear()
    for (const version of fresh.versions) {
      const list = toolboxVersions.get(version.id) ?? []
      list.push(version)
      list.sort((a, b) => a.version - b.version)
      toolboxVersions.set(version.id, list)
    }
    toolboxSnapshots.clear()
    for (const snapshot of fresh.snapshots) {
      const key = snapshotKey(snapshot.toolboxID, snapshot.version)
      toolboxSnapshots.set(key, [...(toolboxSnapshots.get(key) ?? []), snapshot])
    }
    toolboxTests.splice(0, toolboxTests.length, ...fresh.tests)
    toolboxReviews.clear()
    for (const review of fresh.reviews ?? []) {
      const list = toolboxReviews.get(review.toolboxID) ?? []
      list.push(review)
      toolboxReviews.set(review.toolboxID, list)
    }
    toolboxChangeRequests.clear()
    for (const change of fresh.changeRequests ?? []) toolboxChangeRequests.set(change.id, change)
  }

  function conflictAfterReload(
    id: string,
    fields: Toolbox.FieldError[],
  ): { conflict: Toolbox.Conflict } | { errors: Toolbox.FieldError[] } {
    const latest = activeHead(id)
    return latest
      ? { conflict: { fields, current: detailOf(latest) } }
      : { errors: [{ path: ["id"], message: "The toolbox changed or was removed in storage; reload." }] }
  }

  function draftOf(head: ToolboxStore.HeadRecord) {
    return versionsOf(head.id).find((version) => version.version === head.draftVersion)
  }

  function publishedOf(head: ToolboxStore.HeadRecord) {
    return head.publishedVersion === null
      ? undefined
      : versionsOf(head.id).find((version) => version.version === head.publishedVersion)
  }

  function activeHead(id: string) {
    const head = toolboxHeads.get(id)
    return head && !head.deletedAt ? head : undefined
  }

  /** Stored maintainers; a toolbox that predates them keeps its owner as the first maintainer. */
  function maintainersOf(head: ToolboxStore.HeadRecord): string[] {
    const stored = toolboxMaintainers.get(head.id)
    if (stored) return stored
    return head.ownerID === null ? [] : [head.ownerID]
  }

  function visibilityOf(head: ToolboxStore.HeadRecord): Toolbox.Visibility {
    return head.visibility ?? "private"
  }

  function canReadHead(head: ToolboxStore.HeadRecord, actor: Access.Person): boolean {
    return (
      Access.canRead(maintainersOf(head), visibilityOf(head), actor) || deps.grantedRead?.(head.id, actor.id) === true
    )
  }

  function requireMaintain(head: ToolboxStore.HeadRecord, actor: Auth.Actor): void {
    Access.requireMaintain(maintainersOf(head), actor)
    deps.authorizeWrite?.(head.id, actor)
  }

  function requirePropose(head: ToolboxStore.HeadRecord, actor: Auth.Actor): void {
    Access.requirePropose(maintainersOf(head), visibilityOf(head), actor)
    deps.authorizeWrite?.(head.id, actor)
  }

  function maintainerInfos(head: ToolboxStore.HeadRecord): Toolbox.Maintainer[] {
    return maintainersOf(head).map((id) => ({ id: id as Toolbox.Maintainer["id"], name: ownerNameOf(id) ?? id }))
  }

  /** The head always materializes name and enabled from the active version's spec. */
  function withActiveSpec(
    head: ToolboxStore.HeadRecord,
    spec: Toolbox.Spec,
    patch: Partial<ToolboxStore.HeadRecord> = {},
  ): ToolboxStore.HeadRecord {
    return { ...head, ...patch, name: spec.name, enabled: spec.enabled }
  }

  function summariesOfReviews(id: string) {
    return [...(toolboxReviews.get(id) ?? [])].toSorted(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    )
  }

  function draftReviewsOf(id: string) {
    return summariesOfReviews(id).filter((entry) => entry.changeID === undefined)
  }

  function changeReviewsOf(id: string, changeID: string) {
    return summariesOfReviews(id).filter((entry) => entry.changeID === changeID)
  }

  function latestReviewOf(id: string): ToolboxReview.Record | null {
    return draftReviewsOf(id)[0] ?? null
  }

  function latestChangeReviewOf(id: string, changeID: string): ToolboxReview.Record | null {
    return changeReviewsOf(id, changeID)[0] ?? null
  }

  function rememberReview(record: ToolboxReview.Record) {
    const list = toolboxReviews.get(record.toolboxID) ?? []
    const index = list.findIndex((entry) => entry.id === record.id)
    if (index >= 0) list[index] = record
    else list.push(record)
    toolboxReviews.set(record.toolboxID, list)
  }

  async function supersedeReviews(reviews: readonly ToolboxReview.Record[], now: string) {
    for (const review of reviews) {
      const next: ToolboxReview.Record = { ...review, state: "superseded", decidedAt: now }
      await toolboxStore.saveReview(next)
      rememberReview(next)
    }
  }

  async function supersedePendingReviews(toolboxID: string, now: string) {
    await supersedeReviews(
      draftReviewsOf(toolboxID).filter((entry) => entry.state === "pending"),
      now,
    )
  }

  async function supersedeChangePendingReviews(toolboxID: string, changeID: string, now: string) {
    await supersedeReviews(
      changeReviewsOf(toolboxID, changeID).filter((entry) => entry.state === "pending"),
      now,
    )
  }

  function changesOf(id: string) {
    return [...toolboxChangeRequests.values()].filter((entry) => entry.toolboxID === id)
  }

  function changeByID(id: string, changeID: string) {
    const change = toolboxChangeRequests.get(changeID)
    return change && change.toolboxID === id ? change : undefined
  }

  function toChangeRequest(change: ToolboxStore.ChangeRequestRecord, actor?: Auth.Actor): Toolbox.ChangeRequest {
    const head = toolboxHeads.get(change.toolboxID)
    const ownerID = head?.ownerID ?? null
    const envFallback = head?.envFallback ?? false
    const scope = changeScope(change.toolboxID, [ownerID, change.authorID, actor?.id])
    const values = knownSecrets(change.spec, ownerID, envFallback, scope)
    const review = latestChangeReviewOf(change.toolboxID, change.id)
    return {
      id: change.id as Toolbox.ChangeRequest["id"],
      toolboxID: change.toolboxID as Toolbox.ChangeRequest["toolboxID"],
      baseVersion: change.baseVersion,
      revision: change.revision,
      state: change.state,
      title: Redact.text(change.title, values),
      description: Redact.text(change.description, values),
      spec: redactSpec(structuredClone(change.spec), ownerID, envFallback, scope),
      hash: change.hash,
      authorID: change.authorID as Toolbox.ChangeRequest["authorID"],
      authorName: change.authorName,
      review: review ? structuredClone(review) : null,
      ...(change.conflicts === undefined ? {} : { conflicts: structuredClone(change.conflicts) }),
      createdAt: change.createdAt,
      updatedAt: change.updatedAt,
    }
  }

  function expectedChangeConflict(
    change: ToolboxStore.ChangeRequestRecord,
    expectedRevision: number,
    actor?: Auth.Actor,
  ): Builder.SavedChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toChangeRequest(change, actor),
      },
    }
  }

  function changeConflictAfterReload(
    id: string,
    changeID: string,
    expectedRevision: number,
    actor?: Auth.Actor,
  ): Builder.SavedChange {
    const latest = changeByID(id, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toChangeRequest(latest, actor),
      },
    }
  }

  async function persistChange(
    record: ToolboxStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<ToolboxStore.ChangeRequestRecord | undefined> {
    const failed = await toolboxStore.saveChangeRequest(record, expectedRevision).then(
      () => false,
      (cause: unknown) => {
        if (cause instanceof ToolboxStore.ConflictError) return true
        throw cause
      },
    )
    if (!failed) {
      toolboxChangeRequests.set(record.id, record)
      return record
    }
    await reloadToolboxState()
    return undefined
  }

  function ownerNameOf(ownerID: string | null) {
    return options.userName?.(ownerID) ?? null
  }

  function publishedOperations(version: ToolboxStore.VersionRecord): string[] {
    const source = version.spec.sources[0]
    if (!source) return []
    const composites = (version.spec.composites ?? []).map((composite) => composite.name)
    if (source.type === "native") return [...source.tools, ...composites]
    if (source.type === "mcp") {
      const compositeTools = new Set(composites.map((name) => `${version.spec.prefix}_${name}`))
      const mcp = (toolboxSnapshots.get(snapshotKey(version.id, version.version)) ?? [])
        .filter((snapshot) => !compositeTools.has(snapshot.toolName))
        .map((snapshot) => snapshot.definition.remoteName ?? snapshot.toolName)
      return [...mcp, ...composites]
    }
    return [...source.operations.map((operation) => operation.name), ...composites]
  }

  /**
   * The stored semver of a published version. Legacy rows and drafts without a stored semver fall back to the old
   * build-number mapping so responses remain valid shapes.
   */
  function semverOf(record: ToolboxStore.VersionRecord): Toolbox.SemVer {
    if (record.semver) return record.semver
    if (record.status === "draft") return `1.${Math.max(0, record.version - 1)}.0`
    const published = versionsOf(record.id)
      .filter((entry) => entry.status === "published")
      .toSorted((a, b) => a.version - b.version)
    const position = published.findIndex((entry) => entry.version === record.version)
    return `1.${Math.max(0, position >= 0 ? position : record.version - 1)}.0`
  }

  function latestPublishedOf(head: ToolboxStore.HeadRecord): ToolboxStore.VersionRecord | undefined {
    return (
      publishedOf(head) ??
      versionsOf(head.id)
        .filter((entry) => entry.status === "published")
        .toSorted((a, b) => b.version - a.version)[0]
    )
  }

  function snapshotsOfRecord(record: ToolboxStore.VersionRecord): readonly Toolbox.Snapshot[] {
    const stored = toolboxSnapshots.get(snapshotKey(record.id, record.version))
    if (stored && stored.length) return stored
    return snapshotsOf(record.spec, record.id, record.version, record.ownerID, record.envFallback)
  }

  function nextSemver(
    head: ToolboxStore.HeadRecord,
    targetSpec: Toolbox.Spec,
    targetSnapshots: readonly Toolbox.Snapshot[],
    release: { requestedBump?: Toolbox.Bump; rollback?: boolean },
  ): Toolbox.SemVer {
    const latest = latestPublishedOf(head)
    if (!latest) return "0.1.0"
    const current = semverOf(latest)
    if (release.rollback) return bumpSemver(current, "patch")
    const computed = ToolboxSemver.diff(
      { spec: latest.spec, tools: snapshotsOfRecord(latest) },
      { spec: targetSpec, tools: targetSnapshots },
    ).bump
    return bumpSemver(current, higherBump(computed, release.requestedBump))
  }

  function summarizeToolbox(head: ToolboxStore.HeadRecord): Toolbox.Summary {
    const draft = draftOf(head)
    const safe = draft
      ? redactSpec(draft.spec, head.ownerID, head.envFallback, {
          toolboxID: head.id,
          users: [head.ownerID],
        })
      : undefined
    const published = publishedOf(head)
    const latest = latestReviewOf(head.id)
    return {
      id: head.id as Toolbox.Summary["id"],
      name: safe?.name ?? head.name,
      description: safe?.description ?? "",
      category: safe?.category ?? "common",
      prefix: safe?.prefix ?? "",
      enabled: head.enabled,
      draftVersion: head.draftVersion,
      publishedVersion: head.publishedVersion,
      semver: published ? semverOf(published) : null,
      build: published?.version ?? null,
      deprecatedAt: published?.deprecatedAt ?? null,
      yankedAt: published?.yankedAt ?? null,
      publishedOperations: published ? publishedOperations(published) : [],
      ownerID: head.ownerID,
      ownerName: ownerNameOf(head.ownerID),
      visibility: visibilityOf(head),
      maintainers: maintainerInfos(head),
      reviewState: latest?.state ?? null,
      updatedAt: head.updatedAt,
    }
  }

  function detailOf(head: ToolboxStore.HeadRecord): Toolbox.Detail {
    const draft = draftOf(head)
    if (!draft) throw new Error(`Toolbox ${head.id} has no draft version ${head.draftVersion}`)
    const published = publishedOf(head)
    const foundTest =
      toolboxTests
        .filter((test) => test.toolboxID === head.id && test.version === head.draftVersion)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .at(-1) ?? null
    const scope = { toolboxID: head.id, users: [head.ownerID] }
    const lastTest = foundTest ? redactData(foundTest, draft.spec, head.ownerID, head.envFallback, scope) : null
    const latest = latestReviewOf(head.id)
    return {
      id: head.id as Toolbox.Detail["id"],
      spec: redactSpec(draft.spec, head.ownerID, head.envFallback, scope),
      draftVersion: draft.version,
      draftHash: draft.hash,
      publishedVersion: published?.version ?? null,
      publishedHash: published?.hash ?? null,
      publishedAt: published?.publishedAt ?? null,
      lastTest,
      ownerID: head.ownerID,
      ownerName: ownerNameOf(head.ownerID),
      visibility: visibilityOf(head),
      maintainers: maintainerInfos(head),
      apps: head.apps ?? McpApp.OFF,
      ...(draft.apps ? { draftApps: draft.apps } : {}),
      ...(published?.apps ? { publishedApps: published.apps } : {}),
      reviewState: latest?.state ?? null,
      review: latest,
      createdAt: head.createdAt,
      updatedAt: head.updatedAt,
    }
  }

  function toVersionSummary(record: ToolboxStore.VersionRecord): Toolbox.VersionSummary {
    return {
      id: record.id as Toolbox.VersionSummary["id"],
      version: record.version,
      semver: semverOf(record),
      build: record.version,
      status: record.status,
      hash: record.hash,
      note:
        record.note === null
          ? null
          : redactData(record.note, record.spec, record.ownerID, record.envFallback, {
              toolboxID: record.id,
              users: [record.ownerID],
            }),
      revertedFrom: record.revertedFrom,
      deprecatedAt: record.deprecatedAt ?? null,
      yankedAt: record.yankedAt ?? null,
      createdAt: record.createdAt,
      publishedAt: record.publishedAt,
    }
  }

  function versionDetail(record: ToolboxStore.VersionRecord): Toolbox.VersionDetail {
    const snapshots = toolboxSnapshots.get(snapshotKey(record.id, record.version)) ?? []
    const scope = { toolboxID: record.id, users: [record.ownerID] }
    const spec = redactSpec(record.spec, record.ownerID, record.envFallback, scope)
    return {
      ...toVersionSummary(record),
      spec,
      tools: snapshots.map((snapshot) => ({
        toolName: snapshot.toolName,
        definition: redactData(snapshot.definition, record.spec, record.ownerID, record.envFallback, scope),
        hash: snapshot.hash,
      })),
      tests: toolboxTests
        .filter(
          (test) =>
            test.toolboxID === record.id &&
            versionsOf(record.id).some((entry) => entry.version === test.version && entry.hash === record.hash),
        )
        .map((test) => redactData(test, record.spec, record.ownerID, record.envFallback, scope))
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
      references: toolboxReferences(record.id),
    }
  }

  function toolboxReferences(id: string): Toolbox.Reference[] {
    const catalog = toolboxVersionCatalog(id)
    return [...deps.agents()]
      .filter((spec) => !deps.isPersonal?.(spec.id))
      .flatMap((spec) =>
        spec.tools.flatMap((ref) =>
          "toolbox" in ref && ref.toolbox === id
            ? [
                {
                  agentID: spec.id,
                  agentName: spec.name,
                  version: referenceVersion(catalog, ref.version),
                  tools: ref.tools ?? [],
                },
              ]
            : [],
        ),
      )
      .toSorted(
        (a, b) =>
          a.agentName.localeCompare(b.agentName) ||
          (typeof a.version === "number" && typeof b.version === "number"
            ? a.version - b.version
            : String(a.version).localeCompare(String(b.version))),
      )
  }

  /** Range refs appear in references as the build they resolve to; broken refs keep their stored selector. */
  function referenceVersion(
    catalog: ReturnType<typeof toolboxVersionCatalog>,
    selector: number | Toolbox.VersionRange,
  ): number | Toolbox.VersionRange {
    if (typeof selector === "number" || "error" in catalog) return selector
    const resolved = AgentSpec.resolveToolboxVersion(catalog.name, selector, catalog.versions, catalog.channels)
    return "error" in resolved ? selector : resolved.build
  }

  function expectedOf(head: ToolboxStore.HeadRecord): ToolboxStore.Expected {
    return { draftVersion: head.draftVersion, publishedVersion: head.publishedVersion, deletedAt: head.deletedAt }
  }

  /**
   * Environment plaintexts plus the credentials referenced by `spec` itself and its auth connections, resolved for
   * that toolbox owner and effective environment fallback. Legacy credentials stay owner-bound; connections resolve
   * through their recorded secret owner, and personal connections only for the requested user unless a record/export
   * explicitly redacts every personal value of the toolbox.
   */
  function knownSecrets(
    spec?: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): string[] {
    const fallback = effectiveEnvFallback(ownerID, envFallback)
    const values = new Set(redactionValues())
    for (const source of spec?.sources ?? []) {
      if (source.type === "native" || source.type === "mcp") continue
      for (const credential of source.credentials) {
        const workspaceID = scope.toolboxID ? workspaceOf?.(scope.toolboxID) : undefined
        if (!secrets.has(ownerID, credential.secret, fallback, workspaceID)) continue
        try {
          values.add(secrets.resolve(ownerID, credential.secret, fallback, workspaceID))
        } catch {
          // An unresolved reference stays a name only; nothing to redact.
        }
      }
    }
    if (spec?.auth?.length && scope.toolboxID) {
      const schemes = new Set(spec.auth.map((scheme) => scheme.id))
      const personalOwners = new Set(
        (scope.users ?? []).filter((id): id is string => typeof id === "string" && id.length > 0),
      )
      for (const record of connectionRecords.values()) {
        if (record.toolboxID !== scope.toolboxID || !schemes.has(record.authSchemeID)) continue
        if (record.scope === "personal" && (record.ownerID === null || !personalOwners.has(record.ownerID))) continue
        const value = connectionValue(record, ownerID, envFallback)
        if (value) values.add(value)
      }
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  /**
   * Change requests are shared records, so every personal connection value of the toolbox is redacted alongside the
   * named users; edits and returns never persist or expose another user's connection secret.
   */
  function changeScope(toolboxID: string, users: (string | null | undefined)[] = []): RedactionScope {
    const personalOwners = new Set<string>()
    for (const record of connectionRecords.values()) {
      if (record.toolboxID !== toolboxID || record.scope !== "personal" || record.ownerID === null) continue
      personalOwners.add(record.ownerID)
    }
    return { toolboxID, users: [...users, ...personalOwners] }
  }

  async function secretValuesForPins(pins: Toolbox.ToolPin[] | undefined, userID: string | null): Promise<string[]> {
    await refreshConnections()
    const values = new Set(redactionValues())
    for (const pin of pins ?? []) {
      if (!pin.toolboxID || pin.toolboxVersion === undefined) continue
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      if (!version) continue
      for (const value of knownSecrets(version.spec, version.ownerID, version.envFallback, {
        toolboxID: pin.toolboxID,
        users: [userID],
      }))
        values.add(value)
    }
    return [...values].filter((value) => value.length > 0).toSorted((a, b) => b.length - a.length)
  }

  async function runSecretValues(runID: string): Promise<string[]> {
    const cached = runSecrets.get(runID)
    if (cached) {
      return [...new Set([...cached, ...guardrailSecrets.values()])]
        .filter((value) => value.length > 0)
        .toSorted((a, b) => b.length - a.length)
    }
    const run = await options.runs.get(runID)
    const values = await secretValuesForPins(run?.pins, run?.userID ?? null)
    if (run?.status === "running") runSecrets.set(runID, values)
    return values
  }

  function redactData<T>(
    value: T,
    spec?: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): T {
    const values = knownSecrets(spec, ownerID, envFallback, scope)
    return values.length ? (Redact.value(value, values) as T) : value
  }

  function redactSpec(
    spec: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    scope: RedactionScope = {},
  ): Toolbox.Spec {
    return redactData(spec, spec, ownerID, envFallback, scope)
  }

  function urlOrigin(value: string): string | null {
    try {
      return new URL(value).origin
    } catch {
      return null
    }
  }

  async function resolveSecretValue(name: string, ownerID: string | null, envFallback: boolean, toolboxID?: string) {
    await syncSecret(ownerID, name)
    try {
      const workspaceID = toolboxID ? workspaceOf?.(toolboxID) : undefined
      return secrets.resolve(ownerID, name, effectiveEnvFallback(ownerID, envFallback), workspaceID)
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  function scopeTool(tool: Tool.Info): Tool.Info {
    const { lookup } = tool
    return {
      ...tool,
      execute: (input, context) => sessionScoped.run({ runID: context.runID }, () => tool.execute(input, context)),
      ...(lookup
        ? { lookup: (key, options) => sessionScoped.run({ runID: options.runID }, () => lookup(key, options)) }
        : {}),
    }
  }

  function mcpSourceOf(spec: Toolbox.Spec) {
    const index = spec.sources.findIndex((source) => source.type === "mcp")
    const source = spec.sources[index]
    return source?.type === "mcp" ? { index, source } : undefined
  }

  function mcpSourceKey(toolboxID: string, version: number, sourceID: string) {
    return `toolbox:${toolboxID}:${version}:${sourceID}`
  }

  function mcpTargetOf(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    head: Pick<ToolboxStore.HeadRecord, "id" | "ownerID" | "envFallback" | "apps">,
    version: number,
  ) {
    return {
      ...(head.apps?.enabled ? { apps: true } : {}),
      id: mcpSourceKey(head.id, version, source.id),
      prefix: spec.prefix,
      transport: source.transport,
      mayUseEnv: () => effectiveEnvFallback(head.ownerID, head.envFallback),
    } satisfies McpServers.Target
  }

  function selectedMcpTools(source: Toolbox.McpSource, tools: Tool.Info[]) {
    if (source.tools === undefined) return tools
    const allowed = new Set(source.tools)
    return tools.filter((tool) => allowed.has(tool.remoteName ?? tool.name) || allowed.has(tool.name))
  }

  function mcpToolFromSnapshot(live: Tool.Info, definition: Toolbox.Definition): Tool.Info {
    const next: Tool.Info = {
      ...live,
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      strict: definition.strict,
    }
    if (definition.outputSchema === undefined) delete next.outputSchema
    else next.outputSchema = definition.outputSchema
    if (definition.annotations === undefined) delete next.annotations
    else next.annotations = definition.annotations
    if (definition.remoteName === undefined) delete next.remoteName
    else next.remoteName = definition.remoteName
    return next
  }

  /**
   * A compiled tool's MCP Apps facts. Whether an app may call it comes only from what the version pinned, never from
   * what the server says now; what hides a tool from the model comes from either.
   */
  function withApps(tool: Tool.Info, context: CompileContext): Tool.Info {
    const record = versionsOf(context.toolboxID!).find((entry) => entry.version === context.toolboxVersion)?.apps?.[
      tool.name
    ]
    const live = tool.ui
    if (!record && !live) return tool
    const model = (live?.visibility.includes("model") ?? true) && (record?.visibility.includes("model") ?? true)
    const app = record?.visibility.includes("app") ?? false
    const shown = record?.hash !== undefined && toolboxHeads.get(context.toolboxID!)?.apps?.enabled === true
    return {
      ...tool,
      ui: {
        visibility: [...(model ? (["model"] as const) : []), ...(app ? (["app"] as const) : [])],
        ...(shown ? { hash: record.hash } : {}),
      },
    }
  }

  /** The records a synced draft keeps, storing the HTML of each interface by its hash. */
  async function storeApps(toolboxID: string, tools: Tool.Info[], documents: McpServers.Discovery["apps"]) {
    const records: NonNullable<ToolboxStore.VersionRecord["apps"]> = {}
    for (const tool of tools) {
      if (!tool.ui) continue
      const document = documents.get(tool.name)
      if (!document) {
        records[tool.name] = { visibility: tool.ui.visibility }
        continue
      }
      const hash = new Bun.CryptoHasher("sha256").update(document.html).digest("hex")
      await toolboxStore.saveAppResource(toolboxID, hash, document.html)
      records[tool.name] = {
        visibility: tool.ui.visibility,
        uri: tool.ui.resourceUri,
        hash,
        size: Buffer.byteLength(document.html),
        csp: document.csp ?? tool.ui.csp ?? { connectDomains: [], resourceDomains: [] },
      }
    }
    return Object.keys(records).length ? records : undefined
  }

  function withMcpPin(
    tool: Tool.Info,
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    context: CompileContext,
  ): Tool.Info {
    const pin: Toolbox.ToolPin = {
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      sourceID: source.id,
      toolName: tool.name,
      definitionHash: Tool.hash(tool),
    }
    return { ...tool, pin }
  }

  function compileMcpTools(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    context: CompileContext,
    liveTools: Tool.Info[],
  ): Tool.Info[] {
    if (context.toolboxID === undefined || context.toolboxVersion === undefined)
      throw new Error("An MCP toolbox source needs a toolbox version to compile")
    const selected = selectedMcpTools(source, liveTools)
    const key = snapshotKey(context.toolboxID, context.toolboxVersion)
    const published = versionsOf(context.toolboxID).some(
      (version) => version.version === context.toolboxVersion && version.status === "published",
    )
    if (!published) return selected.map((tool) => withApps(withMcpPin(tool, spec, source, context), context))
    return (toolboxSnapshots.get(key) ?? []).map((snapshot) => {
      const definition = snapshot.definition
      const live =
        selected.find(
          (tool) =>
            tool.name === definition.name &&
            (definition.remoteName === undefined || tool.remoteName === definition.remoteName),
        ) ?? selected.find((tool) => definition.remoteName !== undefined && tool.remoteName === definition.remoteName)
      if (!live) throw new Error(`MCP tool '${snapshot.toolName}' is missing from the server`)
      if (Tool.hash(live) !== snapshot.hash)
        throw new Error(
          `MCP tool '${snapshot.toolName}' changed on the server; sync the source and publish a new version`,
        )
      return withApps(withMcpPin(mcpToolFromSnapshot(live, definition), spec, source, context), context)
    })
  }

  function compileTools(spec: Toolbox.Spec, context: CompileContext = {}): Tool.Info[] {
    return withComposites(spec, compileBaseTools(spec, context), context)
  }

  function compileBaseTools(spec: Toolbox.Spec, context: CompileContext = {}): Tool.Info[] {
    const ownerID = context.ownerID ?? null
    const envFallback = context.envFallback ?? true
    const scope = { toolboxID: context.toolboxID, users: [ownerID, context.userID] }
    const safe = redactSpec(spec, ownerID, envFallback, scope)
    const source = safe.sources[0]
    if (!source) throw new Error("Toolbox has no source")
    if (source.type === "native")
      return Native.tools({
        ...options.native,
        gate,
        memory: memoryStore,
        isOptedOut: async (userID) => (await memoryStore.preferences(userID)).optedOut,
        memoryStartedAt: turnStartedAt,
        redactMemory: (text, context) =>
          redactText(text, [
            ...(runSecrets.get(context.runID) ?? redactionValues()),
            ...(context.userID ? secrets.valuesFor(context.userID) : []),
          ]),
        knowledge: knowledge.toolStore,
        ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
        ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
        source,
        category: safe.category,
      })
    if (source.type === "mcp") {
      if (context.toolboxID === undefined || context.toolboxVersion === undefined)
        throw new Error("An MCP toolbox source needs a toolbox version to compile")
      const connection = mcp.get(mcpSourceKey(context.toolboxID, context.toolboxVersion, source.id))
      if ("error" in connection) throw new Error(connection.error)
      return compileMcpTools(spec, source, context, connection.tools)
    }
    const auth = spec.auth ?? []
    const apiSource: Toolbox.ApiSource = source.type === "openapi" ? { ...source, type: "api" } : source
    const tools = HttpOperation.tools({
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      prefix: safe.prefix,
      source: apiSource,
      category: safe.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback, context.toolboxID),
      ...(auth.length ? { auth, resolveAuth: (scheme: Toolbox.AuthScheme) => resolveAuthValue(scheme, context) } : {}),
      approvedInternalHosts: approvedInternalHosts(),
      gate,
      knownSecrets: knownSecrets(spec, ownerID, envFallback, scope),
    })
    const operations = new Map<string, Toolbox.HttpOperation>(
      source.operations.map((operation) => [`${safe.prefix}_${operation.name}`, operation]),
    )
    const annotatedTools = tools.map((tool) => {
      const operation = operations.get(tool.name)
      if (!operation) return tool
      const annotated: Tool.Info = {
        ...tool,
        annotations: annotationsFor(operation),
        ...(operation.output?.schema === undefined ? {} : { outputSchema: operation.output.schema }),
      }
      return tool.pin ? { ...annotated, pin: { ...tool.pin, definitionHash: Tool.hash(annotated) } } : annotated
    })
    return wrapAuthTools(spec, annotatedTools, context)
  }

  function wrapAuthTools(spec: Toolbox.Spec, tools: Tool.Info[], context: CompileContext): Tool.Info[] {
    const auth = spec.auth ?? []
    if (!auth.length) return tools
    const toolboxID = context.toolboxID
    if (toolboxID === undefined) return tools.map(scopeTool)
    const connections = (run: { runID: string; userID?: string }) =>
      Promise.all(
        auth.map(async (scheme): Promise<Tool.Target> => {
          const resolved = { ...context, runID: run.runID, userID: context.userID ?? run.userID }
          const picked = await pickConnection(scheme, resolved)
          const named = { toolboxID, authSchemeID: scheme.id }
          if (!("record" in picked))
            return { ...named, state: picked.state, ...(await connectable(scheme, resolved, picked.state, spec.name)) }
          const { record } = picked
          const state = connectionState(record, scheme, resolved)
          return {
            ...named,
            connectionID: record.id,
            scope: record.scope,
            ...(record.ownerID === null ? {} : { ownerID: record.ownerID }),
            state,
            ...(await connectable(scheme, resolved, state, spec.name)),
          }
        }),
      )
    return tools.map((tool) => scopeTool({ ...tool, connections }))
  }

  function withComposites(spec: Toolbox.Spec, bases: Tool.Info[], context: CompileContext): Tool.Info[] {
    const composites = spec.composites ?? []
    if (!composites.length) return bases
    const source = spec.sources[0]
    if (!source) throw new Error("Toolbox has no source")
    const catalog = compositeBases(spec, bases)
    const ownerID = context.ownerID ?? null
    const envFallback = context.envFallback ?? true
    const scope = { toolboxID: context.toolboxID, users: [ownerID, context.userID] }
    const secrets = knownSecrets(spec, ownerID, envFallback, scope)
    const compiled = Composite.tools({
      prefix: spec.prefix,
      composites,
      bases: catalog,
      sourceID: source.id,
      category: spec.category,
      knownSecrets: secrets,
      ...(context.toolboxID === undefined ? {} : { toolboxID: context.toolboxID }),
      ...(context.toolboxVersion === undefined ? {} : { toolboxVersion: context.toolboxVersion }),
      invoke: (step, args, call) => invokeCompositeStep(spec, catalog, source, context, secrets, step, args, call),
    })
    return [...bases, ...wrapAuthTools(spec, compiled, context)]
  }

  function compositeBases(spec: Toolbox.Spec, tools: Tool.Info[]): Composite.Base[] {
    const source = spec.sources[0]
    return tools.map((tool) => ({
      localName: localNameOf(spec, tool),
      tool,
      http: source?.type === "api" || source?.type === "openapi",
    }))
  }

  function localNameOf(spec: Toolbox.Spec, tool: Tool.Info): string {
    const source = spec.sources[0]
    if (source?.type === "native") return tool.name
    if (source?.type === "mcp") return tool.remoteName ?? tool.name
    const prefix = `${spec.prefix}_`
    return tool.name.startsWith(prefix) ? tool.name.slice(prefix.length) : tool.name
  }

  async function invokeCompositeStep(
    spec: Toolbox.Spec,
    bases: readonly Composite.Base[],
    source: Toolbox.ToolboxSourceRef,
    context: CompileContext,
    secrets: readonly string[],
    step: Toolbox.CompositeStep,
    args: Record<string, unknown>,
    call: Tool.Context,
  ): Promise<Composite.StepResult> {
    const base = bases.find((entry) => entry.localName === step.operation)
    if (!base) return { output: "", error: `Unknown operation '${step.operation}'` }
    const key = `${call.idempotencyKey ?? `${call.runID}:${call.callID}`}:${step.id}`
    if (source.type === "api" || source.type === "openapi") {
      const apiSource: Toolbox.ApiSource = source.type === "openapi" ? { ...source, type: "api" } : source
      const operation = apiSource.operations.find((entry) => entry.name === step.operation)
      if (!operation) return { output: "", error: `Unknown operation '${step.operation}'` }
      const ownerID = context.ownerID ?? null
      const envFallback = context.envFallback ?? true
      const auth = spec.auth ?? []
      try {
        const result = await HttpOperation.call(
          {
            prefix: spec.prefix,
            source: apiSource,
            operation,
            resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback, context.toolboxID),
            ...(auth.length
              ? { auth, resolveAuth: (scheme: Toolbox.AuthScheme) => resolveAuthValue(scheme, context) }
              : {}),
            approvedInternalHosts: approvedInternalHosts(),
            gate,
            knownSecrets: secrets,
            signal: call.signal,
            idempotencyKey: key,
          },
          args,
        )
        return {
          output: result.output,
          ...(result.status === undefined ? {} : { status: result.status }),
          ...(result.error === undefined ? {} : { error: result.error }),
          ...(result.unknown ? { unknown: true as const } : {}),
        }
      } catch (cause) {
        const error = cause instanceof Tool.Error ? cause : new Tool.Error(message(cause), { unknown: true })
        return { output: "", error: error.message, ...(error.unknown ? { unknown: true as const } : {}) }
      }
    }
    try {
      const parsed = base.tool.input.safeParse(args)
      if (!parsed.success) {
        const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
        return { output: "", error: `Invalid arguments for '${base.tool.name}': ${details.join("; ")}.` }
      }
      const result = await base.tool.execute(parsed.data, { ...call, idempotencyKey: key })
      const output = typeof result === "string" ? result : result.output
      return { output: Redact.text(output, secrets) }
    } catch (cause) {
      const error = cause instanceof Tool.Error ? cause : new Tool.Error(message(cause), { unknown: true })
      return {
        output: "",
        error: Redact.text(error.message, secrets),
        ...(error.unknown ? { unknown: true as const } : {}),
      }
    }
  }

  function snapshotsOf(
    spec: Toolbox.Spec,
    toolboxID: string,
    version: number,
    ownerID: string | null = null,
    envFallback = true,
  ): ToolboxStore.SnapshotRecord[] {
    return compileTools(spec, { toolboxID, toolboxVersion: version, ownerID, envFallback }).map((tool) => ({
      toolboxID,
      version,
      toolName: tool.name,
      definition: Tool.definition(tool),
      hash: Tool.hash(tool),
    }))
  }

  function validateMcpSource(
    spec: Toolbox.Spec,
    source: Toolbox.McpSource,
    ownerID: string | null,
    envFallback: boolean,
  ): Toolbox.FieldError[] {
    const errors: Toolbox.FieldError[] = []
    const fail = (path: (string | number)[], text: string) => void errors.push({ path, message: text })
    if (spec.sources.length !== 1) fail(["sources"], "A toolbox needs exactly one MCP source")
    if (!/^[a-z0-9][a-z0-9-]*$/.test(spec.prefix) || spec.prefix.length > 24)
      fail(["prefix"], "Use lowercase letters, digits and - (at most 24)")
    if (source.transport.type !== "http")
      fail(["sources", 0, "transport"], "Stdio MCP servers are not supported; use an HTTP MCP server instead")
    else {
      const [name] = McpServers.refused(source.transport, deps.settings().registry.allowEnv)
      if (name)
        fail(
          ["sources", 0, "transport", "headers"],
          `Environment variable ${name} is not allowed; enable it in settings registry.allowEnv`,
        )
      else if (McpServers.envNames(source.transport).length && !effectiveEnvFallback(ownerID, envFallback))
        fail(["sources", 0, "transport", "headers"], McpServers.OWNER_NEEDS_ADMIN)
      if (!allowedEndpoint(source.transport.url, approvedInternalHosts()))
        fail(
          ["sources", 0, "transport", "url"],
          "Use a public http or https URL, or ask the operator to approve the internal host",
        )
    }
    const seen = new Set<string>()
    source.tools?.forEach((name, index) => {
      if (seen.has(name)) fail(["sources", 0, "tools", index], `Tool '${name}' is listed twice`)
      seen.add(name)
    })
    return errors
  }

  function validateSpec(
    spec: Toolbox.Spec,
    ownerID: string | null = null,
    envFallback = true,
    toolboxID?: string,
  ): Toolbox.FieldError[] {
    const source = spec.sources[0]
    if (source?.type === "mcp") {
      const mcpErrors = validateMcpSource(spec, source, ownerID, envFallback)
      if (mcpErrors.length) return mcpErrors
      return validateComposites(spec, ownerID, envFallback, toolboxID)
    }
    const apiSpec = source?.type === "openapi" ? { ...spec, sources: [apiSourceOf(source)] } : spec
    const errors = source?.type === "native" ? Native.validateSpec(spec) : HttpOperation.validateSpec(apiSpec)
    if (errors.length) return errors
    const endpointErrors: Toolbox.FieldError[] = []
    const approved = approvedInternalHosts()
    const endpointAllowed = (value: string) => allowedEndpoint(value, approved)
    ;(spec.auth ?? []).forEach((scheme, index) => {
      if (scheme.type !== "oauth2") return
      if (scheme.authorizationUrl && !endpointAllowed(scheme.authorizationUrl))
        endpointErrors.push({
          path: ["auth", index, "authorizationUrl"],
          message: "Use a public https URL, or ask the operator to approve the internal host",
        })
      if (!endpointAllowed(scheme.tokenUrl))
        endpointErrors.push({
          path: ["auth", index, "tokenUrl"],
          message: "Use a public https URL, or ask the operator to approve the internal host",
        })
    })
    if (endpointErrors.length) return endpointErrors
    try {
      compileTools(spec, { ownerID, envFallback, ...(toolboxID === undefined ? {} : { toolboxID }) })
    } catch (cause) {
      return [{ path: ["sources"], message: message(cause) }]
    }
    return validateComposites(spec, ownerID, envFallback, toolboxID)
  }

  function validateComposites(
    spec: Toolbox.Spec,
    ownerID: string | null,
    envFallback: boolean,
    toolboxID?: string,
  ): Toolbox.FieldError[] {
    if (!(spec.composites ?? []).length) return []
    const source = spec.sources[0]
    try {
      const version =
        toolboxID === undefined
          ? undefined
          : (draftOf(toolboxHeads.get(toolboxID)!)?.version ?? publishedOf(toolboxHeads.get(toolboxID)!)?.version)
      const context = {
        ownerID,
        envFallback,
        ...(toolboxID === undefined ? {} : { toolboxID }),
        ...(version === undefined ? {} : { toolboxVersion: version }),
      }
      if (source?.type === "mcp" && (toolboxID === undefined || version === undefined))
        return Composite.validate(spec, mcpCompositeBases(spec), { requireSchemas: false })
      const bases = compileBaseTools(spec, context)
      return Composite.validate(spec, compositeBases(spec, bases))
    } catch (cause) {
      if (source?.type === "mcp") return Composite.validate(spec, mcpCompositeBases(spec), { requireSchemas: false })
      return [{ path: ["composites"], message: message(cause) }]
    }
  }

  function mcpCompositeBases(spec: Toolbox.Spec): Composite.Base[] {
    const source = spec.sources[0]
    const names = source?.type === "mcp" ? (source.tools ?? []) : []
    return names.map((localName) => ({
      localName,
      http: false,
      tool: Tool.define({
        name: `${spec.prefix}_${localName}`,
        description: localName,
        input: z.unknown(),
        parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
        strict: false,
        execute: async () => "",
        effect: "read",
        trust: "untrusted",
      }),
    }))
  }

  function apiSourceOf(source: Toolbox.OpenApiSource): Toolbox.ApiSource {
    return {
      type: "api",
      id: source.id,
      name: source.name,
      baseUrl: source.baseUrl,
      credentials: source.credentials,
      allowHosts: source.allowHosts,
      limits: source.limits,
      operations: source.operations,
    }
  }

  async function compileOpenApiSources(
    spec: Toolbox.Spec,
  ): Promise<{ spec: Toolbox.Spec } | { errors: Toolbox.FieldError[] }> {
    const errors: Toolbox.FieldError[] = []
    const sources: Toolbox.ToolboxSourceRef[] = []
    for (const [index, source] of spec.sources.entries()) {
      if (source.type !== "openapi") {
        sources.push(source)
        continue
      }
      const compiled = await ToolboxOpenApi.compileSource(options.files, source)
      if ("errors" in compiled) {
        errors.push(
          ...compiled.errors.map((error) => ({
            path: ["sources", index, ...error.path],
            message: error.message,
          })),
        )
        continue
      }
      sources.push({ ...source, operations: compiled.operations })
    }
    return errors.length ? { errors } : { spec: { ...spec, sources } }
  }

  async function saveToolbox(
    input: Toolbox.Input | Toolbox.UpdateInput,
    previous: ToolboxStore.HeadRecord | undefined,
    actor: Auth.Actor,
    imported = false,
  ): Promise<Builder.SavedToolbox> {
    if (!previous && actor) deps.authorizeCreate?.(actor)
    await refreshConnections()
    const expectedDraftVersion = "expectedDraftVersion" in input ? input.expectedDraftVersion : undefined
    if (previous && expectedDraftVersion !== undefined && expectedDraftVersion !== previous.draftVersion) {
      return {
        conflict: {
          fields: [
            {
              path: ["expectedDraftVersion"],
              message: `Draft is at version ${previous.draftVersion}; expected ${expectedDraftVersion}`,
            },
          ],
          current: detailOf(previous),
        },
      }
    }
    const parsed = Toolbox.Input.safeParse(input)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const ownerID = previous ? previous.ownerID : actor.id
    const envFallback = previous ? previous.envFallback : actor.role === "admin"
    const compiled = await compileOpenApiSources(parsed.data)
    if ("errors" in compiled) return { errors: compiled.errors }
    const spec = redactSpec(compiled.spec, ownerID, envFallback, {
      ...(previous ? { toolboxID: previous.id } : {}),
      users: [ownerID],
    })
    if (previous && draftOf(previous)?.hash === Hash.toolboxSpec(spec)) {
      const stored = await toolboxStore.head(previous.id)
      if (
        stored &&
        stored.draftVersion === previous.draftVersion &&
        stored.publishedVersion === previous.publishedVersion &&
        stored.deletedAt === previous.deletedAt
      )
        return { detail: detailOf(previous) }
      await reloadToolboxState()
      return conflictAfterReload(previous.id, [
        { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
      ])
    }
    const errors: Toolbox.FieldError[] = []
    const others = [...toolboxHeads.values()].filter((head) => !head.deletedAt && head.id !== previous?.id)
    if (others.some((head) => head.name.toLowerCase() === spec.name.toLowerCase())) {
      errors.push({ path: ["name"], message: `A toolbox named '${spec.name}' already exists` })
    }
    const previousSpec = previous && draftOf(previous)?.spec
    if (previous && previousSpec && previousSpec.prefix !== spec.prefix) {
      errors.push({ path: ["prefix"], message: "The prefix cannot change: policies name its tools by it" })
    }
    if (others.some((head) => draftOf(head)?.spec.prefix === spec.prefix)) {
      errors.push({ path: ["prefix"], message: `Another toolbox uses the prefix '${spec.prefix}'` })
    }
    if (previous) errors.push(...credentialErrors(spec, previous, actor, [previousSpec, publishedOf(previous)?.spec]))
    errors.push(...validateSpec(spec, ownerID, envFallback, previous?.id))
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const id = previous?.id ?? Id.create("toolbox")
    const versionNumber = Math.max(0, ...versionsOf(id).map((entry) => entry.version)) + 1
    const baseHead: ToolboxStore.HeadRecord = previous ?? {
      id,
      name: "",
      enabled: false,
      draftVersion: versionNumber,
      publishedVersion: null,
      ownerID,
      envFallback,
      visibility: "private",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    const head = withActiveSpec(baseHead, spec, {
      id,
      draftVersion: versionNumber,
      publishedVersion: previous?.publishedVersion ?? null,
      ownerID,
      envFallback,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      deletedAt: null,
    })
    const version: ToolboxStore.VersionRecord = {
      id,
      version: versionNumber,
      spec,
      hash: Hash.toolboxSpec(spec),
      status: "draft",
      note: null,
      revertedFrom: null,
      ownerID,
      envFallback,
      createdAt: now,
      publishedAt: null,
      savedBy: actor.id,
      // Editing a held draft keeps it held while the server it names stays the same.
      ...(imported || (previous && isHeld(draftOf(previous)) && sameServer(previousSpec, spec)) ? { held: true } : {}),
      ...(previous && draftOf(previous)?.apps && sameServer(previousSpec, spec)
        ? { apps: draftOf(previous)!.apps }
        : {}),
    }
    if (previous) {
      const failed = await toolboxStore.save(head, version, expectedOf(previous)).then(
        () => false,
        (cause: unknown) => {
          if (cause instanceof ToolboxStore.ConflictError) return cause.message
          throw cause
        },
      )
      if (failed) {
        await reloadToolboxState()
        return conflictAfterReload(previous.id, [
          { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
        ])
      }
    } else {
      await toolboxStore.create(head, version)
      await toolboxStore.saveMaintainers(head, [actor.id])
      toolboxMaintainers.set(id, [actor.id])
    }
    if (previous) await supersedePendingReviews(id, now)
    toolboxHeads.set(id, head)
    toolboxVersions.set(
      id,
      [...versionsOf(id), version].sort((a, b) => a.version - b.version),
    )
    if (!isHeld(version)) await startToolboxMcpVersion(head, version.version, spec)
    refresh()
    if (!previous) await placed?.(head.id, actor)
    return { detail: detailOf(head) }
  }

  function sameServer(before: Toolbox.Spec | undefined, after: Toolbox.Spec) {
    const found = before && mcpSourceOf(before)
    const next = mcpSourceOf(after)
    return !!found && !!next && Hash.sha256(found.source.transport) === Hash.sha256(next.source.transport)
  }

  /** Why an imported draft could not be saved, checked without saving it or contacting its server. */
  function importCheck(spec: Toolbox.Spec, toolboxID: string | undefined, actor: Auth.Actor) {
    const previous = toolboxID === undefined ? undefined : activeHead(toolboxID)
    try {
      if (previous && (hidden?.(previous.id, actor) || !canReadHead(previous, actor)))
        return { reason: "name_taken" as const, message: "A toolbox with this name already exists" }
      if (previous) requireMaintain(previous, actor)
      else deps.authorizeCreate?.(actor)
    } catch (cause) {
      if (cause instanceof Access.ForbiddenError) return { reason: "not_permitted" as const, message: cause.message }
      throw cause
    }
    const others = [...toolboxHeads.values()].filter((head) => !head.deletedAt && head.id !== previous?.id)
    if (others.some((head) => head.name.toLowerCase() === spec.name.toLowerCase()))
      return { reason: "name_taken" as const, message: `A toolbox named '${spec.name}' already exists` }
    if (others.some((head) => draftOf(head)?.spec.prefix === spec.prefix))
      return { reason: "prefix_taken" as const, message: `Another toolbox uses the prefix '${spec.prefix}'` }
    const owner = previous ? previous.ownerID : actor.id
    const errors = validateSpec(spec, owner, previous ? previous.envFallback : actor.role === "admin", previous?.id)
    const [error] = previous
      ? [...credentialErrors(spec, previous, actor, [draftOf(previous)?.spec, publishedOf(previous)?.spec]), ...errors]
      : errors
    return error ? { reason: "invalid" as const, message: error.message } : undefined
  }

  async function forkToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.ForkInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedToolbox> {
    const parsed = Toolbox.ForkInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const source =
      parsed.data.version === undefined
        ? (publishedOf(head) ?? draftOf(head))
        : versionsOf(head.id).find((entry) => entry.version === parsed.data.version)
    if (!source)
      return {
        errors: [
          {
            path: ["version"],
            message:
              parsed.data.version === undefined
                ? "The toolbox has no version to fork"
                : `Version ${parsed.data.version} does not exist`,
          },
        ],
      }
    const spec: Toolbox.Input = {
      ...source.spec,
      name: parsed.data.name,
      prefix: parsed.data.prefix,
      description: parsed.data.description,
    }
    // A copy of a held draft is held too: forking is no more a test or a review than importing was.
    return saveToolbox(spec, undefined, actor, isHeld(source))
  }

  function validateToolbox(head: ToolboxStore.HeadRecord): Toolbox.Validation {
    const draft = draftOf(head)
    if (!draft) return { ok: false, errors: [{ path: ["id"], message: "The toolbox has no draft" }], tools: [] }
    const errors = validateSpec(draft.spec, head.ownerID, head.envFallback, head.id)
    let tools: Toolbox.Snapshot[] = []
    if (!errors.length) {
      try {
        tools = snapshotsOf(draft.spec, head.id, draft.version, head.ownerID, head.envFallback).map((snapshot) => ({
          toolName: snapshot.toolName,
          definition: snapshot.definition,
          hash: snapshot.hash,
        }))
      } catch (cause) {
        errors.push({ path: ["sources"], message: message(cause) })
      }
    }
    return { ok: errors.length === 0, errors, tools }
  }

  async function testToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.TestInput,
    actor: Auth.Actor,
  ): Promise<Toolbox.TestResult | { errors: Toolbox.FieldError[] }> {
    await refreshConnections()
    const input = Toolbox.TestInput.parse(rawInput)
    const draft = draftOf(head)
    const ownerID = head.ownerID
    const envFallback = head.envFallback
    const scope = { toolboxID: head.id, users: [actor.id] }
    const values = knownSecrets(draft?.spec, ownerID, envFallback, scope)
    const safe = draft ? redactSpec(draft.spec, ownerID, envFallback, scope) : undefined
    const testUserID = actor.role === "admin" ? null : actor.id
    const testAuthModes = Object.fromEntries(
      (safe?.auth ?? []).map((scheme) => [
        scheme.id,
        actor.role === "admin" ? ("shared" as const) : ("per-user" as const),
      ]),
    )
    const source = safe?.sources[0]
    const baseRequest: Toolbox.TestRequest = {
      method: "GET",
      url: Redact.text(source?.type === "api" ? source.baseUrl : "", values),
      headers: {},
    }
    if (!draft || !source || source.type !== "api") {
      return {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: baseRequest,
        error:
          source?.type === "native"
            ? "Core toolbox tools are validated, not previewed here"
            : "The toolbox has no API source",
      }
    }
    const operation = source.operations.find((entry) => entry.name === input.operation)
    if (!operation) {
      return {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: { ...baseRequest, method: "GET" },
        error: `Unknown operation '${input.operation}'`,
      }
    }
    let request: Toolbox.TestRequest
    try {
      request = HttpOperation.preview(
        {
          prefix: safe!.prefix,
          source,
          operation,
          ...(safe!.auth?.length ? { auth: safe!.auth } : {}),
          knownSecrets: values,
        },
        input.arguments,
      )
    } catch (cause) {
      const result: Toolbox.TestResult = {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request: { ...baseRequest, method: operation.method },
        error: Redact.text(message(cause), values),
      }
      await recordTest(head, draft.version, input, result, actor)
      return result
    }
    const binding = Hash.sha256({
      actorID: actor.id,
      toolboxID: head.id,
      draftVersion: draft.version,
      draftHash: draft.hash,
      operation: operation.name,
      arguments: input.arguments,
      risk: operation.risk,
      request,
    })
    let confirmed = false
    if (operation.risk === "read") {
      if (input.confirmationToken !== undefined) {
        const errors = verifyConfirmation(input.confirmationToken, binding)
        if (errors.length) return { errors }
        confirmations.delete(input.confirmationToken)
      }
      confirmed = true
    } else if (!input.confirm) {
      const token = crypto.randomUUID()
      pruneConfirmations()
      confirmations.set(token, { binding, expiresAt: Date.now() + confirmationTtlMs })
      return {
        passed: false,
        confirmationRequired: true,
        confirmationToken: token,
        operation: input.operation,
        request,
      }
    } else {
      const errors = verifyConfirmation(input.confirmationToken, binding)
      if (errors.length) return { errors }
      confirmations.delete(input.confirmationToken!)
      confirmed = true
    }
    if (!confirmed) return { passed: false, confirmationRequired: false, operation: input.operation, request }
    // A draft may hold references nobody approved; a non-owner's test sends only what the published version does.
    const refused = credentialErrors(draft.spec, head, actor, [publishedOf(head)?.spec])[0]
    if (refused) {
      const result: Toolbox.TestResult = {
        passed: false,
        confirmationRequired: false,
        operation: input.operation,
        request,
        error: "This draft has a credential that is not published yet; its owner or an admin must test it",
      }
      await recordTest(head, draft.version, input, result, actor)
      return result
    }
    const tool = HttpOperation.create({
      toolboxID: head.id,
      toolboxVersion: draft.version,
      prefix: safe!.prefix,
      source,
      operation,
      category: safe!.category,
      resolveSecret: (name) => resolveSecretValue(name, ownerID, envFallback, head.id),
      ...(safe!.auth?.length
        ? {
            auth: safe!.auth,
            resolveAuth: (scheme: Toolbox.AuthScheme) =>
              resolveAuthValue(scheme, {
                toolboxID: head.id,
                toolboxVersion: draft.version,
                ownerID,
                envFallback,
                authModes: testAuthModes,
                userID: testUserID,
              }),
          }
        : {}),
      approvedInternalHosts: approvedInternalHosts(),
      gate,
      knownSecrets: values,
    })
    const registry = Tool.registry([tool])
    const prepared = registry.prepare(tool.name, JSON.stringify(input.arguments))
    const result: Toolbox.TestResult =
      "error" in prepared
        ? {
            passed: false,
            confirmationRequired: false,
            operation: input.operation,
            request,
            error: prepared.error,
          }
        : await registry
            .execute(prepared, { runID: "toolbox_test", callID: Id.create("toolboxTest"), step: 1 })
            .then((outcome) => ({
              passed: !outcome.isError,
              confirmationRequired: false,
              operation: input.operation,
              request,
              ...(outcome.isError ? { error: outcome.output } : { output: outcome.output }),
            }))
    await recordTest(head, draft.version, input, result, actor)
    return result
  }

  async function testMcpSource(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.SourceTestInput,
    actor: Auth.Actor,
  ): Promise<Toolbox.SourceTestResult | { errors: Toolbox.FieldError[] }> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const sourceID = input.sourceID ?? draft.spec.sources.find((source) => source.type === "mcp")?.id
    const index = draft.spec.sources.findIndex((source) => source.type === "mcp" && source.id === sourceID)
    const source = draft.spec.sources[index]
    if (source?.type !== "mcp")
      return {
        errors: [
          {
            path: index < 0 ? ["sourceID"] : ["sources", index, "type"],
            message: index < 0 ? `Unknown MCP source '${sourceID ?? ""}'` : `Source '${sourceID}' is not an MCP source`,
          },
        ],
      }
    const staticErrors = validateMcpSource(draft.spec, source, head.ownerID, head.envFallback)
    if (staticErrors.length) return { errors: staticErrors }
    const refused = credentialErrors(draft.spec, head, actor, [publishedOf(head)?.spec])
    if (refused.length) return { errors: refused }
    const discovered = await mcp.test(mcpTargetOf(draft.spec, source, head, draft.version)).then(
      (tools) => ({ tools }),
      (cause: unknown) => ({ error: message(cause) }),
    )
    if ("error" in discovered)
      return {
        errors: [
          {
            path: ["sources", index, "transport"],
            message: `Cannot connect: ${discovered.error}`,
          },
        ],
      }
    return {
      tools: discovered.tools.map((tool) => ({ name: tool.name, description: tool.description })),
    }
  }

  function verifyConfirmation(token: string | undefined, binding: string): Toolbox.FieldError[] {
    if (!token)
      return [{ path: ["confirmationToken"], message: "Preview the request first; confirmationToken is required." }]
    const entry = confirmations.get(token)
    if (!entry) return [{ path: ["confirmationToken"], message: "Unknown confirmation token; preview the test again." }]
    if (entry.expiresAt <= Date.now()) {
      confirmations.delete(token)
      return [{ path: ["confirmationToken"], message: "Confirmation expired; preview the test again." }]
    }
    if (entry.binding !== binding)
      return [
        {
          path: ["confirmationToken"],
          message: "The draft or arguments changed since the preview; preview the test again.",
        },
      ]
    return []
  }

  function pruneConfirmations() {
    const now = Date.now()
    for (const [token, entry] of confirmations) if (entry.expiresAt <= now) confirmations.delete(token)
  }

  async function recordTest(
    head: ToolboxStore.HeadRecord,
    version: number,
    input: Toolbox.TestInput,
    result: Toolbox.TestResult,
    actor: Auth.Actor,
  ) {
    const values = knownSecrets(draftOf(head)?.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const record: Toolbox.TestRecord = {
      id: Id.create("toolboxTest") as Toolbox.TestRecord["id"],
      toolboxID: head.id as Toolbox.TestRecord["toolboxID"],
      version,
      operation: input.operation,
      input: Redact.value(input.arguments, values) as Record<string, unknown>,
      result: Redact.value(result, values) as Toolbox.TestResult,
      passed: result.passed,
      createdAt: new Date().toISOString(),
    }
    await toolboxStore.addTest(record)
    toolboxTests.push(record)
  }

  function expectedConflict(
    head: ToolboxStore.HeadRecord,
    input: { expectedDraftVersion?: number; expectedPublishedVersion?: number | null },
  ): { conflict: Toolbox.Conflict } | undefined {
    const fields: Toolbox.FieldError[] = []
    if (input.expectedDraftVersion !== undefined && input.expectedDraftVersion !== head.draftVersion)
      fields.push({
        path: ["expectedDraftVersion"],
        message: `Draft is at version ${head.draftVersion}; expected ${input.expectedDraftVersion}`,
      })
    if (input.expectedPublishedVersion !== undefined && input.expectedPublishedVersion !== head.publishedVersion)
      fields.push({
        path: ["expectedPublishedVersion"],
        message: `Published version is ${head.publishedVersion ?? "none"}; expected ${input.expectedPublishedVersion ?? "none"}`,
      })
    return fields.length ? { conflict: { fields, current: detailOf(head) } } : undefined
  }

  /** Who saved the drafts a publish of `draft` would release, and who asks for it. */
  function governanceOfDraft(
    head: ToolboxStore.HeadRecord,
    draft: ToolboxStore.VersionRecord,
    publisher: string,
  ): ReleaseApproval.Governance {
    const covered = Math.max(
      0,
      ...versionsOf(head.id).map((entry) =>
        ReleaseApproval.approved(entry.governance) ? (entry.governance!.covers ?? 0) : 0,
      ),
    )
    const drafts = versionsOf(head.id).filter(
      (entry) => entry.status === "draft" && entry.version > covered && entry.version <= draft.version,
    )
    const incomplete = drafts.some((entry) => !entry.savedBy)
    return {
      contributors: ReleaseApproval.unique([
        ...drafts.map((entry) => entry.savedBy),
        publisher,
        ...(incomplete ? [head.ownerID] : []),
      ]),
      ...(incomplete ? { incomplete: true } : {}),
      covers: draft.version,
    }
  }

  /** Who built a published version, as far as it is known. */
  function contributorsOfVersion(record: ToolboxStore.VersionRecord): string[] {
    return record.governance?.contributors ?? ReleaseApproval.unique([record.ownerID])
  }

  /** The author of a change request, and whoever built its base while nobody has approved that. */
  function contributorsOfChange(toolboxID: string, change: { authorID: string; baseVersion: number }): string[] {
    const base = versionsOf(toolboxID).find((entry) => entry.version === change.baseVersion)
    return ReleaseApproval.unique([
      change.authorID,
      ...(base && !ReleaseApproval.approved(base.governance) ? contributorsOfVersion(base) : []),
    ])
  }

  function recordApproved(toolboxID: string, actor: Auth.Actor, contributors: string[]) {
    const head = toolboxHeads.get(toolboxID)!
    const published = publishedOf(head)
    return deps.recordConfig(
      "config.toolbox.approved",
      actor.id,
      toolboxID,
      published?.version ?? null,
      published?.hash ?? null,
      contributors,
    )
  }

  /** Approves or rejects a published version from the approval queue, as `governanceOfDraft` recorded it. */
  async function decideVersion(
    id: string,
    versionNumber: number,
    action: "approve" | "reject",
    note: string | null,
    actor: Auth.Actor,
  ): Promise<{ errors: Toolbox.FieldError[] } | undefined | Record<string, never>> {
    Access.requireDecide(actor)
    const head = activeHead(id)
    const record = versionsOf(id).find((entry) => entry.version === versionNumber && entry.status === "published")
    if (!head || !record) return undefined
    if (ReleaseApproval.approved(record.governance))
      return { errors: [{ path: ["version"], message: `Version ${versionNumber} is already approved` }] }
    const contributors = contributorsOfVersion(record)
    if (action === "approve") {
      if (!record.governance) Access.requireAdmin(actor)
      if (contributors.includes(actor.id)) {
        await deps.recordConfig(
          "config.toolbox.approval_refused",
          actor.id,
          id,
          versionNumber,
          record.hash,
          contributors,
        )
        throw new Access.ForbiddenError(ReleaseApproval.CONTRIBUTOR_REFUSAL)
      }
    }
    const {
      approval: _approval,
      rejection: _rejection,
      ...held
    } = record.governance ?? {
      contributors,
      incomplete: true,
    }
    const decision = { by: actor.id, byName: actor.name, at: new Date().toISOString(), note, source: "queue" as const }
    const updated: ToolboxStore.VersionRecord = {
      ...record,
      governance: { ...held, ...(action === "approve" ? { approval: decision } : { rejection: decision }) },
    }
    await toolboxStore.updateVersion(updated)
    toolboxVersions.set(
      id,
      versionsOf(id).map((entry) => (entry.version === versionNumber ? updated : entry)),
    )
    await deps.recordConfig(
      action === "approve" ? "config.toolbox.approved" : "config.toolbox.rejected",
      actor.id,
      id,
      versionNumber,
      record.hash,
      contributors,
    )
    return {}
  }

  async function publishVersion(
    head: ToolboxStore.HeadRecord,
    target: ToolboxStore.VersionRecord,
    note: string | null,
    revertedFrom: number | null,
    finalize?: { review: ToolboxReview.Record; actor: Auth.Actor; decisionNote: string | null },
    release: { requestedBump?: Toolbox.Bump; rollback?: boolean; governance?: ReleaseApproval.Governance } = {},
  ): Promise<Builder.SavedToolbox> {
    // Without a review decision, only putting back an approved version makes anything live.
    if (!finalize && deps.releaseRule.enforced() && !(release.rollback && ReleaseApproval.approved(release.governance)))
      return {
        errors: [
          {
            path: ["review"],
            message: release.rollback
              ? "This version was never approved by a second person, so it cannot be rolled back to"
              : "A second person must approve this toolbox: submit it for review",
          },
        ],
      }
    await refreshConnections()
    const errors = validateSpec(target.spec, head.ownerID, head.envFallback, head.id)
    if (errors.length) return { errors }
    const now = new Date().toISOString()
    const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
    const mcpSource = mcpSourceOf(target.spec)
    if (mcpSource) {
      const failed = await mcp.replace(mcpTargetOf(target.spec, mcpSource.source, head, versionNumber)).then(
        () => undefined,
        (cause: unknown) => message(cause),
      )
      if (failed)
        return {
          errors: [{ path: ["sources", mcpSource.index, "transport"], message: `Cannot connect: ${failed}` }],
        }
    }
    const snapshots = snapshotsOf(target.spec, head.id, versionNumber, head.ownerID, head.envFallback)
    const version: ToolboxStore.VersionRecord = {
      id: head.id,
      version: versionNumber,
      semver: nextSemver(head, target.spec, snapshots, release),
      spec: target.spec,
      hash: Hash.toolboxSpec(target.spec),
      status: "published",
      note,
      revertedFrom,
      ownerID: head.ownerID,
      envFallback: head.envFallback,
      createdAt: now,
      publishedAt: now,
      ...(target.apps ? { apps: target.apps } : {}),
      ...(release.governance
        ? {
            governance: finalize
              ? {
                  ...release.governance,
                  approval: {
                    by: finalize.actor.id,
                    byName: finalize.actor.name,
                    at: now,
                    note: finalize.decisionNote,
                    source: "review" as const,
                  },
                }
              : release.governance,
          }
        : {}),
    }
    const finalized: ToolboxReview.Record | undefined = finalize
      ? {
          ...finalize.review,
          state: "approved",
          reviewerID: finalize.actor.id as ToolboxReview.Record["reviewerID"],
          reviewerName: finalize.actor.name,
          decisionNote: finalize.decisionNote,
          publishedVersion: versionNumber,
          decidedAt: now,
        }
      : undefined
    const updated = withActiveSpec(head, target.spec, { publishedVersion: versionNumber, updatedAt: now })
    const failed = await toolboxStore.publish(updated, version, snapshots, expectedOf(head), finalized).then(
      () => false,
      (cause: unknown) => {
        if (cause instanceof ToolboxStore.ConflictError) return cause.message
        throw cause
      },
    )
    if (failed) {
      await reloadToolboxState()
      return conflictAfterReload(head.id, [
        { path: ["publishedVersion"], message: "The toolbox changed in storage; reload and retry." },
      ])
    }
    toolboxHeads.set(head.id, updated)
    toolboxVersions.set(
      head.id,
      [...versionsOf(head.id), version].sort((a, b) => a.version - b.version),
    )
    toolboxSnapshots.set(snapshotKey(head.id, versionNumber), snapshots)
    if (finalized) rememberReview(finalized)
    await reconnectToolboxMcpFor(head.id, versionNumber)
    refresh()
    return { detail: detailOf(updated) }
  }

  async function publishToolbox(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.PublishInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    await refreshConnections()
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const published = publishedOf(head)
    if (published && Governance.riskChanged(published.spec, draft.spec))
      return {
        errors: [{ path: ["review"], message: "Changing a tool's risk label needs review before publishing" }],
      }
    const note = input.note === undefined ? null : Redact.text(input.note, values)
    return publishVersion(head, draft, note, null, undefined, {
      requestedBump: input.bump,
      governance: governanceOfDraft(head, draft, actor.id),
    })
  }

  async function changeLifecycle(
    id: string,
    versionNumber: number,
    action: AuditReport.LifecycleAction,
    actor: Auth.Actor,
  ): Promise<Builder.SavedVersion | undefined> {
    const head = activeHead(id)
    if (!head) return undefined
    requireMaintain(head, actor)
    const record = versionsOf(id).find((entry) => entry.version === versionNumber)
    if (!record) return undefined
    if (record.status !== "published")
      return { errors: [{ path: ["version"], message: `Version ${versionNumber} is not a published version` }] }
    const now = new Date().toISOString()
    const updated: ToolboxStore.VersionRecord = {
      ...record,
      ...(action === "deprecate" ? { deprecatedAt: record.deprecatedAt ?? now } : {}),
      ...(action === "undeprecate" ? { deprecatedAt: null } : {}),
      ...(action === "yank" ? { yankedAt: record.yankedAt ?? now } : {}),
    }
    await toolboxStore.updateVersion(updated)
    toolboxVersions.set(
      id,
      versionsOf(id).map((entry) => (entry.version === updated.version ? updated : entry)),
    )
    refresh()
    const entry = AuditReport.lifecycleEntry({
      action,
      toolboxID: head.id,
      version: updated.version,
      semver: semverOf(updated),
      actorID: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
    })
    lifecycleAudit.push(entry)
    await options.lifecycleAudit?.(entry)
    return { version: versionDetail(updated) }
  }

  function syncToolbox(id: string, sourceID: string, actor: Auth.Actor): Promise<Builder.SyncedToolbox | undefined>
  function syncToolbox(
    id: string,
    input: Builder.ToolboxSyncInput,
    actor: Auth.Actor,
  ): Promise<Builder.SyncedToolbox | undefined>
  function syncToolbox(
    id: string,
    sourceID: string,
    input: Builder.ToolboxSyncInput,
    actor: Auth.Actor,
  ): Promise<Builder.SyncedToolbox | undefined>
  async function syncToolbox(
    id: string,
    sourceIDOrInput: string | Builder.ToolboxSyncInput,
    inputOrActor?: Builder.ToolboxSyncInput | Auth.Actor,
    maybeActor?: Auth.Actor,
  ): Promise<Builder.SyncedToolbox | undefined> {
    const isActor = (value: unknown): value is Auth.Actor =>
      typeof value === "object" && value !== null && "role" in value && "id" in value
    const input: Builder.ToolboxSyncInput =
      typeof sourceIDOrInput === "string"
        ? maybeActor === undefined && isActor(inputOrActor)
          ? {}
          : ((inputOrActor as Builder.ToolboxSyncInput | undefined) ?? {})
        : sourceIDOrInput
    const actor =
      typeof sourceIDOrInput === "string"
        ? (maybeActor ?? (isActor(inputOrActor) ? inputOrActor : undefined))
        : isActor(inputOrActor)
          ? inputOrActor
          : maybeActor
    return serialize(async () => {
      const head = activeHead(id)
      if (!head) return undefined
      if (!actor) return { errors: [{ path: ["actor"], message: "An actor is required to sync a source" }] }
      requireMaintain(head, actor)
      const stale = expectedConflict(head, input)
      if (stale) return stale
      const draft = draftOf(head)
      if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
      const sourceID =
        typeof sourceIDOrInput === "string"
          ? sourceIDOrInput
          : (sourceIDOrInput.sourceID ?? draft.spec.sources.find((source) => source.type === "mcp")?.id)
      const found = draft.spec.sources.find((source) => source.type === "mcp" && source.id === sourceID)
      if (found?.type !== "mcp") {
        const index = sourceID === undefined ? -1 : draft.spec.sources.findIndex((source) => source.id === sourceID)
        return {
          errors: [
            {
              path: index < 0 ? ["sourceID"] : ["sources", index, "type"],
              message:
                index < 0 ? `Unknown MCP source '${sourceID ?? ""}'` : `Source '${sourceID}' is not an MCP source`,
            },
          ],
        }
      }
      const staticErrors = validateMcpSource(draft.spec, found, head.ownerID, head.envFallback)
      if (staticErrors.length) return { errors: staticErrors }
      const discovered = await mcp
        .discover(mcpTargetOf(draft.spec, found, head, draft.version), (tools) => selectedMcpTools(found, tools))
        .then(
          (result) => result,
          (cause: unknown) => ({ error: message(cause) }),
        )
      if ("error" in discovered)
        return {
          errors: [
            {
              path: ["sources", draft.spec.sources.indexOf(found), "transport"],
              message: `Cannot connect: ${discovered.error}`,
            },
          ],
        }
      const selected = selectedMcpTools(found, discovered.tools)
      const after: ToolboxStore.SnapshotRecord[] = selected.map((tool) => ({
        toolboxID: head.id,
        version: 0,
        toolName: tool.name,
        definition: Tool.definition(tool),
        hash: Tool.hash(tool),
      }))
      const published = publishedOf(head)
      const before = published ? (toolboxSnapshots.get(snapshotKey(head.id, published.version)) ?? []) : []
      const diff: Builder.ToolboxSyncDiff = { tools: diffSnapshots(before, after) }
      const now = new Date().toISOString()
      const versionNumber = Math.max(0, ...versionsOf(head.id).map((entry) => entry.version)) + 1
      const apps = await storeApps(head.id, selected, discovered.apps)
      const version: ToolboxStore.VersionRecord = {
        ...(apps ? { apps } : {}),
        id: head.id,
        version: versionNumber,
        spec: draft.spec,
        hash: Hash.toolboxSpec(draft.spec),
        status: "draft",
        note: null,
        revertedFrom: null,
        ownerID: head.ownerID,
        envFallback: head.envFallback,
        createdAt: now,
        publishedAt: null,
        savedBy: actor.id,
      }
      const updated = withActiveSpec(head, draft.spec, { draftVersion: versionNumber, updatedAt: now })
      const failed = await toolboxStore.save(updated, version, expectedOf(head)).then(
        () => false,
        (cause: unknown) => {
          if (cause instanceof ToolboxStore.ConflictError) return cause.message
          throw cause
        },
      )
      if (failed) {
        await reloadToolboxState()
        return conflictAfterReload(head.id, [
          { path: ["draftVersion"], message: "The toolbox changed in storage; reload and retry." },
        ])
      }
      await supersedePendingReviews(head.id, now)
      toolboxHeads.set(head.id, updated)
      toolboxVersions.set(
        head.id,
        [...versionsOf(head.id), version].sort((a, b) => a.version - b.version),
      )
      await startToolboxMcpVersion(updated, versionNumber, draft.spec)
      await reconnectToolboxMcpFor(head.id, versionNumber)
      refresh()
      return {
        detail: detailOf(updated),
        diff,
        // A tool whose app could not be read keeps working as text.
        ...(discovered.failures.size
          ? { appFailures: [...discovered.failures].map(([toolName, reason]) => ({ toolName, reason })) }
          : {}),
      }
    })
  }

  function diffSnapshots(
    before: ToolboxStore.SnapshotRecord[],
    after: ToolboxStore.SnapshotRecord[],
  ): Builder.ToolDefinitionChange[] {
    const left = new Map(before.map((snapshot) => [snapshot.toolName, snapshot.hash]))
    const right = new Map(after.map((snapshot) => [snapshot.toolName, snapshot.hash]))
    return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((toolName) => {
      const first = left.get(toolName) ?? null
      const second = right.get(toolName) ?? null
      return first === second ? [] : [{ toolName, before: first, after: second }]
    })
  }

  async function rollbackToolbox(
    head: ToolboxStore.HeadRecord,
    input: Toolbox.RollbackInput,
  ): Promise<Builder.SavedToolbox> {
    const stale = expectedConflict(head, input)
    if (stale) return stale
    const target = versionsOf(head.id).find((entry) => entry.version === input.version && entry.status === "published")
    if (!target)
      return { errors: [{ path: ["version"], message: `Version ${input.version} is not a published version` }] }
    return publishVersion(head, target, null, target.version, undefined, {
      rollback: true,
      ...(target.governance ? { governance: target.governance } : {}),
    })
  }

  async function importToolbox(
    head: ToolboxStore.HeadRecord,
    input: OpenApiContract.Input,
    actor: Auth.Actor,
  ): Promise<Builder.SavedImport> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    if (draft.spec.sources[0]?.type === "native")
      return { errors: [{ path: ["sources"], message: "OpenAPI import needs an API source" }] }
    const parsed = ToolboxOpenApi.importDocument(input.document)
    if ("errors" in parsed) return { errors: parsed.errors }
    const preview = (detail: Toolbox.Detail, imported: string[]): Builder.SavedImport => ({
      result: { detail, info: parsed.info, operations: parsed.operations, warnings: parsed.warnings, imported },
    })
    if (input.operations === undefined) return preview(detailOf(head), [])
    const errors: Toolbox.FieldError[] = []
    if (!input.operations.length)
      errors.push({ path: ["operations"], message: "Select at least one operation to import" })
    const byKey = new Map(parsed.operations.map((candidate) => [candidate.key, candidate]))
    const firstSource = draft.spec.sources[0]
    const existingNames = new Set(firstSource?.type === "api" ? firstSource.operations.map((entry) => entry.name) : [])
    const seenKeys = new Set<string>()
    const chosen: Toolbox.HttpOperation[] = []
    input.operations.forEach((key, index) => {
      if (seenKeys.has(key)) {
        errors.push({ path: ["operations", index], message: `Operation '${key}' is selected more than once` })
        return
      }
      seenKeys.add(key)
      const candidate = byKey.get(key)
      if (!candidate) {
        errors.push({ path: ["operations", index], message: `Unknown operation '${key}' in the OpenAPI document` })
        return
      }
      if (!candidate.compatible || !candidate.operation) {
        const reason =
          candidate.warnings.map((warning) => warning.message).join("; ") || "not compatible with the toolbox executor"
        errors.push({ path: ["operations", index], message: `Operation '${key}' is incompatible: ${reason}` })
        return
      }
      if (existingNames.has(candidate.name)) {
        errors.push({
          path: ["operations", index],
          message: `Operation '${candidate.name}' already exists in the toolbox`,
        })
        return
      }
      chosen.push(candidate.operation)
    })
    if (errors.length) return { errors }
    const source = draft.spec.sources[0]
    if (!source || source.type !== "api")
      return { errors: [{ path: ["sources"], message: "The toolbox has no API source" }] }
    const merged: Toolbox.UpdateInput = {
      ...draft.spec,
      sources: [{ ...source, operations: [...source.operations, ...chosen] }, ...draft.spec.sources.slice(1)],
      expectedDraftVersion: input.expectedDraftVersion ?? head.draftVersion,
    }
    const saved = await saveToolbox(merged, head, actor)
    if ("errors" in saved) return { errors: saved.errors }
    if ("conflict" in saved) return { conflict: saved.conflict }
    return preview(saved.detail, input.operations)
  }

  async function syncSourceToolbox(
    head: ToolboxStore.HeadRecord,
    sourceID: string,
    input: Api.SyncInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedSync> {
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    const index = draft.spec.sources.findIndex((entry) => entry.id === sourceID)
    if (index < 0) return { errors: [{ path: ["sourceID"], message: `No source '${sourceID}' in this toolbox` }] }
    const source = draft.spec.sources[index]
    if (!source || source.type !== "openapi")
      return { errors: [{ path: ["sourceID"], message: `Source '${sourceID}' is not an openapi source` }] }
    const expected = input.expectedDraftVersion ?? head.draftVersion
    if (expected !== head.draftVersion)
      return {
        conflict: {
          fields: [
            {
              path: ["expectedDraftVersion"],
              message: `Draft is at version ${head.draftVersion}; expected ${expected}`,
            },
          ],
          current: detailOf(head),
        },
      }
    const compiled = ToolboxOpenApi.compileDocument(source, input.document)
    if ("errors" in compiled) return { errors: compiled.errors }
    const stored = await FileStore.putOpenApiDocument(options.files, input.document)
    const same = stored.hash === source.document.hash
    if (same) await options.files.remove([FileStore.openApiDocumentKey(stored.fileID)])
    const nextSource: Toolbox.OpenApiSource = {
      ...source,
      document: same ? source.document : stored,
      operations: compiled.operations,
    }
    const sources = draft.spec.sources.map((entry, at) => (at === index ? nextSource : entry))
    const saved = await saveToolbox({ ...draft.spec, sources, expectedDraftVersion: expected }, head, actor)
    if ("errors" in saved || "conflict" in saved) {
      if (!same) await options.files.remove([FileStore.openApiDocumentKey(stored.fileID)])
      return "errors" in saved ? { errors: saved.errors } : { conflict: saved.conflict }
    }
    const beforeSpec = redactSpec(
      draft.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, actor.id]),
    )
    const beforeSource = beforeSpec.sources[index]
    const afterSource = saved.detail.spec.sources[index]
    const before = beforeSource?.type === "openapi" ? beforeSource.operations : []
    const after = afterSource?.type === "openapi" ? afterSource.operations : []
    return { result: { detail: saved.detail, diff: operationDiff(before, after) } }
  }

  function operationDiff(before: Toolbox.HttpOperation[], after: Toolbox.HttpOperation[]): Api.SyncChange[] {
    const left = new Map(before.map((operation) => [operation.name, operation]))
    const right = new Map(after.map((operation) => [operation.name, operation]))
    return [...new Set([...left.keys(), ...right.keys()])].toSorted().flatMap((name) => {
      const first = left.get(name) ?? null
      const second = right.get(name) ?? null
      if (first && second && Hash.sha256(first) === Hash.sha256(second)) return []
      return [{ name, before: first, after: second }]
    })
  }

  async function submitToolbox(
    head: ToolboxStore.HeadRecord,
    rawInput: ToolboxReview.SubmitInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedReview> {
    await refreshConnections()
    const parsed = ToolboxReview.SubmitInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale && "conflict" in stale) return { conflict: stale.conflict }
    const draft = draftOf(head)
    if (!draft) return { errors: [{ path: ["id"], message: "The toolbox has no draft" }] }
    if (draft.version !== head.draftVersion || draft.hash !== Hash.toolboxSpec(draft.spec))
      return {
        errors: [{ path: ["draftVersion"], message: "The draft does not match its stored version; save it again" }],
      }
    const now = new Date().toISOString()
    await supersedePendingReviews(head.id, now)
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: draft.version,
      hash: draft.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      createdAt: now,
      decidedAt: null,
    })
    await toolboxStore.saveReview(review)
    rememberReview(review)
    return { review }
  }

  async function rejectToolbox(
    head: ToolboxStore.HeadRecord,
    reviewID: string,
    rawInput: ToolboxReview.DecideInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedReview> {
    await refreshConnections()
    const parsed = ToolboxReview.DecideInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale && "conflict" in stale) return { conflict: stale.conflict }
    const review = draftReviewsOf(head.id).find((entry) => entry.id === reviewID)
    if (!review) return { errors: [{ path: ["reviewID"], message: `Unknown review '${reviewID}'` }] }
    if (review.state !== "pending")
      return { errors: [{ path: ["state"], message: `Review is already ${review.state}` }] }
    const draft = draftOf(head)
    const values = knownSecrets(draft?.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    await toolboxStore.saveReview(updated)
    rememberReview(updated)
    return { review: updated }
  }

  async function approveToolbox(
    head: ToolboxStore.HeadRecord,
    reviewID: string,
    rawInput: ToolboxReview.DecideInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedToolbox> {
    await refreshConnections()
    const parsed = ToolboxReview.DecideInput.safeParse(rawInput)
    if (!parsed.success)
      return {
        errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })),
      }
    const stale = expectedConflict(head, parsed.data)
    if (stale) return stale
    const review = draftReviewsOf(head.id).find((entry) => entry.id === reviewID)
    if (!review) return { errors: [{ path: ["reviewID"], message: `Unknown review '${reviewID}'` }] }
    if (review.state !== "pending")
      return { errors: [{ path: ["state"], message: `Review is already ${review.state}` }] }
    const draft = draftOf(head)
    const governance = draft && governanceOfDraft(head, draft, review.submitterID)
    if (draft && governance)
      await deps.releaseRule.requireSecondPerson(
        "config.toolbox.approval_refused",
        actor,
        head.id,
        draft.version,
        draft.hash,
        governance.contributors,
      )
    const version = versionsOf(head.id).find((entry) => entry.version === review.version)
    if (
      !draft ||
      !version ||
      draft.version !== review.version ||
      draft.hash !== review.hash ||
      version.hash !== review.hash ||
      Hash.toolboxSpec(version.spec) !== review.hash
    )
      return {
        errors: [
          {
            path: ["review"],
            message: "The draft changed since this review was submitted; submit the current draft for review",
          },
        ],
      }
    const specErrors = validateSpec(draft.spec, head.ownerID, head.envFallback, head.id)
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(draft.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(draft.spec, head.ownerID, head.envFallback, {
      toolboxID: head.id,
      users: [actor.id],
    })
    const decisionNote = parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values)
    const saved = await publishVersion(head, draft, decisionNote, null, { review, actor, decisionNote }, { governance })
    if ("detail" in saved) await recordApproved(head.id, actor, governance!.contributors)
    return saved
  }

  /** Every place a spec sends a stored secret or an environment value, with what decides where it goes. */
  function secretUsesOf(spec: Toolbox.Spec | undefined): { key: string; path: (string | number)[] }[] {
    return (spec?.sources ?? []).flatMap((source, at) => {
      if (source.type === "mcp") {
        if (!McpServers.envNames(source.transport).length) return []
        const { url, headers } = source.transport
        const sorted = Object.entries(headers ?? {}).toSorted(([a], [b]) => (a < b ? -1 : 1))
        return [{ key: JSON.stringify(["mcp", url, sorted]), path: ["sources", at, "transport", "headers"] }]
      }
      if (source.type === "native") return []
      return source.credentials.map(({ secret, scheme, host, header, prefix }, index) => ({
        key: JSON.stringify(["credential", secret, scheme, host, header, prefix]),
        path: ["sources", at, "credentials", index],
      }))
    })
  }

  /**
   * A credential names a secret of the toolbox's owner, so only the owner or an admin decides which one goes where.
   * Everyone else may keep the references in `known` but not add or change one.
   */
  function credentialErrors(
    spec: Toolbox.Spec,
    head: ToolboxStore.HeadRecord,
    actor: Auth.Actor,
    known: readonly (Toolbox.Spec | undefined)[],
  ): Toolbox.FieldError[] {
    if (Access.canManage(head.ownerID, actor)) return []
    const allowed = new Set(known.flatMap(secretUsesOf).map((use) => use.key))
    return secretUsesOf(spec)
      .filter((use) => !allowed.has(use.key))
      .map((use) => ({ path: use.path, message: "Only the toolbox owner or an admin may add or change a credential" }))
  }

  function missingSecretErrors(spec: Toolbox.Spec, head: ToolboxStore.HeadRecord): Toolbox.FieldError[] {
    const envFallback = effectiveEnvFallback(head.ownerID, head.envFallback)
    const missingSecrets: Toolbox.FieldError[] = []
    spec.sources.forEach((source, sourceIndex) => {
      if (source.type === "native" || source.type === "mcp") return
      source.credentials.forEach((credential, credentialIndex) => {
        if (secrets.has(head.ownerID, credential.secret, envFallback, workspaceOf?.(head.id))) return
        missingSecrets.push({
          path: ["sources", sourceIndex, "credentials", credentialIndex, "secret"],
          message: `Secret '${credential.secret}' is not set for this toolbox owner`,
        })
      })
    })
    return missingSecrets
  }

  async function openChangeRequest(
    head: ToolboxStore.HeadRecord,
    rawInput: Toolbox.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange> {
    requirePropose(head, actor)
    const parsed = Toolbox.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = versionsOf(head.id).find((entry) => entry.version === parsed.data.baseVersion)
    if (!base || base.status !== "published")
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const scope = changeScope(head.id, [head.ownerID, actor.id])
    const spec = redactSpec(base.spec, head.ownerID, head.envFallback, scope)
    const values = knownSecrets(base.spec, head.ownerID, head.envFallback, scope)
    const now = new Date().toISOString()
    const change: ToolboxStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      toolboxID: head.id,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: Redact.text(parsed.data.title ?? "", values),
      description: Redact.text(parsed.data.description ?? "", values),
      spec,
      hash: Hash.toolboxSpec(spec),
      authorID: actor.id,
      authorName: actor.name,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toChangeRequest(saved, actor) }
  }

  async function updateChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: Toolbox.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange | undefined> {
    requirePropose(head, actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = Toolbox.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const parsedSpec = Toolbox.Spec.safeParse({
      ...parsed.data,
      description: parsed.data.description ?? change.spec.description,
    })
    if (!parsedSpec.success) return { errors: zodErrors(parsedSpec.error.issues) }
    const scope = changeScope(head.id, [head.ownerID, actor.id])
    const spec = redactSpec(parsedSpec.data, head.ownerID, head.envFallback, scope)
    const errors: Toolbox.FieldError[] = []
    const others = [...toolboxHeads.values()].filter((entry) => !entry.deletedAt && entry.id !== head.id)
    if (others.some((entry) => entry.name.toLowerCase() === spec.name.toLowerCase())) {
      errors.push({ path: ["name"], message: `A toolbox named '${spec.name}' already exists` })
    }
    const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
    const stablePrefix = base?.spec.prefix ?? change.spec.prefix
    if (spec.prefix !== stablePrefix) {
      errors.push({ path: ["prefix"], message: "The prefix cannot change: policies name its tools by it" })
    }
    if (others.some((entry) => draftOf(entry)?.spec.prefix === spec.prefix)) {
      errors.push({ path: ["prefix"], message: `Another toolbox uses the prefix '${spec.prefix}'` })
    }
    errors.push(...validateSpec(spec, head.ownerID, head.envFallback, head.id))
    if (errors.length) return { errors }
    const values = knownSecrets(spec, head.ownerID, head.envFallback, scope)
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = {
      id: change.id,
      toolboxID: change.toolboxID,
      baseVersion: change.baseVersion,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: parsed.data.title === undefined ? change.title : Redact.text(parsed.data.title, values),
      description:
        parsed.data.description === undefined ? change.description : Redact.text(parsed.data.description, values),
      spec,
      hash: Hash.toolboxSpec(spec),
      authorID: change.authorID,
      authorName: change.authorName,
      createdAt: change.createdAt,
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  async function submitChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange | undefined> {
    requirePropose(head, actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = ToolboxReview.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    await supersedeChangePendingReviews(head.id, change.id, now)
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const review = ToolboxReview.Record.parse({
      id: Id.create("toolboxReview"),
      toolboxID: head.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID: change.id,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: ToolboxStore.ChangeRequestRecord = {
      ...change,
      state: "submitted",
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    await toolboxStore.saveReview(review)
    rememberReview(review)
    return { change: toChangeRequest(saved, actor) }
  }

  async function approveChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange | undefined> {
    if (!Access.canDecide(actor)) requireMaintain(head, actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    const contributors = contributorsOfChange(head.id, change)
    await deps.releaseRule.requireSecondPerson(
      "config.toolbox.approval_refused",
      actor,
      head.id,
      change.baseVersion,
      change.hash,
      contributors,
    )
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = ToolboxReview.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = latestChangeReviewOf(head.id, change.id)
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before approving" }] }
    if (review.revision !== change.revision || review.hash !== change.hash)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const published = publishedOf(head)
    if (!published || change.baseVersion !== published.version)
      return {
        errors: [
          {
            path: ["baseVersion"],
            message: `The change request is based on version ${change.baseVersion}; rebase onto the published version first`,
          },
        ],
      }
    if (change.conflicts && change.conflicts.length)
      return {
        errors: [
          { path: ["conflicts"], message: "Resolve the rebase conflicts before publishing this change request" },
        ],
      }
    const specErrors = [
      ...credentialErrors(change.spec, head, actor, [published.spec]),
      ...validateSpec(change.spec, head.ownerID, head.envFallback, head.id),
    ]
    if (specErrors.length) return { errors: specErrors }
    const missing = missingSecretErrors(change.spec, head)
    if (missing.length) return { errors: missing }
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const decisionNote = parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values)
    const target: ToolboxStore.VersionRecord = {
      id: head.id,
      version: change.baseVersion,
      spec: change.spec,
      hash: change.hash,
      status: "draft",
      note: null,
      revertedFrom: null,
      ownerID: head.ownerID,
      envFallback: head.envFallback,
      createdAt: change.createdAt,
      publishedAt: null,
    }
    const result = await publishVersion(
      head,
      target,
      decisionNote,
      null,
      { review, actor, decisionNote },
      { governance: { contributors } },
    )
    if ("errors" in result) return { errors: result.errors }
    if ("conflict" in result) {
      const latest = changeByID(head.id, change.id)
      return latest
        ? { conflict: { fields: result.conflict.fields, current: toChangeRequest(latest, actor) } }
        : { errors: [{ path: ["conflicts"], message: "The toolbox changed while publishing; reload and retry." }] }
    }
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "approved", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    await recordApproved(head.id, actor, contributors)
    return { change: toChangeRequest(saved, actor) }
  }

  async function rejectChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange | undefined> {
    if (!Access.canDecide(actor)) requireMaintain(head, actor)
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    const parsed = ToolboxReview.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = latestChangeReviewOf(head.id, change.id)
    if (!review || review.state !== "pending")
      return { errors: [{ path: ["review"], message: "Submit the change request for review before rejecting" }] }
    if (review.revision !== change.revision)
      return {
        errors: [
          {
            path: ["review"],
            message:
              "The change request changed since this review was submitted; submit the current revision for review",
          },
        ],
      }
    const values = knownSecrets(
      change.spec,
      head.ownerID,
      head.envFallback,
      changeScope(head.id, [head.ownerID, change.authorID, actor.id]),
    )
    const now = new Date().toISOString()
    const updated = ToolboxReview.Record.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note === undefined ? null : Redact.text(parsed.data.note, values),
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    await toolboxStore.saveReview(updated)
    rememberReview(updated)
    const next: ToolboxStore.ChangeRequestRecord = { ...change, state: "rejected", updatedAt: now }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  async function rebaseChangeRequest(
    head: ToolboxStore.HeadRecord,
    changeID: string,
    rawInput: ToolboxReview.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedChange | undefined> {
    const change = changeByID(head.id, changeID)
    if (!change) return undefined
    if (change.authorID === actor.id) requirePropose(head, actor)
    else requireMaintain(head, actor)
    const parsed = ToolboxReview.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = expectedChangeConflict(change, parsed.data.expectedRevision, actor)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const latest = publishedOf(head)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The toolbox has no published version to rebase onto" }] }
    const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }],
      }
    if (base.version === latest.version) return { change: toChangeRequest(change, actor) }
    const merged = ToolboxChanges.merge(base.spec, change.spec, latest.spec)
    const scope = changeScope(head.id, [head.ownerID, change.authorID, actor.id])
    const spec = redactSpec(merged.spec, head.ownerID, head.envFallback, scope)
    const hash = Hash.toolboxSpec(spec)
    const conflicts = merged.conflicts
    const conflictsChanged = JSON.stringify(change.conflicts ?? []) !== JSON.stringify(conflicts)
    if (change.baseVersion === latest.version && change.hash === hash && !conflictsChanged)
      return { change: toChangeRequest(change, actor) }
    const now = new Date().toISOString()
    const next: ToolboxStore.ChangeRequestRecord = {
      id: change.id,
      toolboxID: change.toolboxID,
      baseVersion: latest.version,
      revision: change.revision + 1,
      state: change.state,
      title: change.title,
      description: change.description,
      spec,
      hash,
      authorID: change.authorID,
      authorName: change.authorName,
      conflicts,
      createdAt: change.createdAt,
      updatedAt: now,
    }
    const saved = await persistChange(next, change.revision)
    if (!saved) return changeConflictAfterReload(head.id, changeID, change.revision, actor)
    return { change: toChangeRequest(saved, actor) }
  }

  function toolboxVersionCatalog(id: string): AgentSpec.ToolboxVersions | { error: string } {
    const head = toolboxHeads.get(id)
    if (!head || head.deletedAt) return { error: `Unknown toolbox '${id}'` }
    if (!head.enabled) return { error: `Toolbox '${head.name}' is disabled` }
    return {
      name: head.name,
      versions: versionsOf(id)
        .filter((entry) => entry.status === "published")
        .map((entry) => ({
          build: entry.version,
          semver: semverOf(entry),
          deprecatedAt: entry.deprecatedAt ?? null,
          yankedAt: entry.yankedAt ?? null,
        })),
    }
  }

  function toolboxCatalog(
    id: string,
    version: number,
    authModes?: Record<string, AgentSpecContract.AuthMode>,
  ): { name: string; tools: Tool.Info[]; operations: Record<string, string> } | { error: string } {
    const head = toolboxHeads.get(id)
    if (!head || head.deletedAt) return { error: `Unknown toolbox '${id}'` }
    if (!head.enabled) return { error: `Toolbox '${head.name}' is disabled` }
    const record = versionsOf(id).find((entry) => entry.version === version && entry.status === "published")
    if (!record) return { error: `Toolbox '${head.name}' has no published version ${version}` }
    const source = record.spec.sources[0]
    if (!source) return { error: `Toolbox '${head.name}' has no source` }
    if (authModes) {
      for (const [schemeID, mode] of Object.entries(authModes)) {
        const scheme = record.spec.auth?.find((entry) => entry.id === schemeID)
        if (!scheme) return { error: `Toolbox '${head.name}' has no auth scheme '${schemeID}'` }
        if (mode !== "shared" && scheme.type === "oauth2" && scheme.flow === "clientCredentials")
          return {
            error: `Auth scheme '${schemeID}' uses client credentials and can only resolve a shared connection`,
          }
      }
    }
    try {
      const safe = redactSpec(record.spec, record.ownerID, record.envFallback, {
        toolboxID: id,
        users: [record.ownerID],
      })
      const tools = compileTools(record.spec, {
        toolboxID: id,
        toolboxVersion: version,
        ownerID: record.ownerID,
        envFallback: record.envFallback,
        ...(authModes ? { authModes } : {}),
      })
      const operations = Object.fromEntries(
        tools.map((tool) => {
          const composite = (safe.composites ?? []).find((entry) => `${safe.prefix}_${entry.name}` === tool.name)
          if (composite) return [tool.name, composite.name]
          const first = safe.sources[0]
          if (first?.type === "native") return [tool.name, tool.name]
          if (first?.type === "mcp") return [tool.name, tool.remoteName ?? tool.name]
          if (first?.type !== "api") return [tool.name, ""]
          const operation = first.operations.find((entry) => `${safe.prefix}_${entry.name}` === tool.name)
          return [tool.name, operation?.name ?? ""]
        }),
      )
      return { name: head.name, tools, operations }
    } catch (cause) {
      return { error: `Toolbox '${head.name}' cannot compile: ${message(cause)}` }
    }
  }

  function recoverPins(pins: Toolbox.ToolPin[]): { path: (string | number)[]; message: string }[] {
    const errors: { path: (string | number)[]; message: string }[] = []
    pins.forEach((pin, index) => {
      if (!pin.toolboxID) return
      const at = ["pins", index]
      if (pin.toolboxVersion === undefined) {
        errors.push({ path: [...at, "toolboxVersion"], message: `Tool '${pin.toolName}' has no toolbox version` })
        return
      }
      const head = toolboxHeads.get(pin.toolboxID)
      if (!head || head.deletedAt) {
        errors.push({ path: [...at, "toolboxID"], message: `Toolbox '${pin.toolboxID}' is missing` })
        return
      }
      if (!head.enabled) {
        errors.push({ path: [...at, "toolboxID"], message: `Toolbox '${head.name}' is disabled` })
        return
      }
      const version = versionsOf(pin.toolboxID).find(
        (entry) => entry.version === pin.toolboxVersion && entry.status === "published",
      )
      if (!version) {
        errors.push({
          path: [...at, "toolboxVersion"],
          message: `Toolbox '${head.name}' has no published version ${pin.toolboxVersion}`,
        })
        return
      }
      try {
        const tools = compileTools(version.spec, {
          toolboxID: pin.toolboxID,
          toolboxVersion: pin.toolboxVersion,
          ownerID: version.ownerID,
          envFallback: version.envFallback,
        })
        const tool = tools.find((entry) => entry.name === pin.toolName)
        if (!tool) {
          errors.push({
            path: [...at, "toolName"],
            message: `Tool '${pin.toolName}' is no longer in toolbox '${head.name}' version ${pin.toolboxVersion}`,
          })
          return
        }
        const hash = Tool.hash(tool)
        const snapshot = toolboxSnapshots
          .get(snapshotKey(pin.toolboxID, pin.toolboxVersion))
          ?.find((entry) => entry.toolName === pin.toolName)
        if (!snapshot)
          errors.push({
            path: [...at, "toolName"],
            message: `Tool '${pin.toolName}' has no definition snapshot in toolbox '${head.name}' version ${pin.toolboxVersion}`,
          })
        // A native tool is this server's own code, so the snapshot taken at publish may be from an earlier build.
        else if (
          version.spec.sources[0]?.type === "native"
            ? !Native.accepts(tool, pin.definitionHash)
            : hash !== pin.definitionHash || snapshot.hash !== hash
        )
          errors.push({
            path: [...at, "definitionHash"],
            message: `Tool '${pin.toolName}' is incompatible: its definition hash changed`,
          })
      } catch (cause) {
        errors.push({ path: at, message: `Tool '${pin.toolName}' cannot recompile: ${message(cause)}` })
      }
    })
    return errors
  }

  /** Matches a pinned tool name to the toolbox operation or native tool it selects. */
  function operationNameForPin(
    spec: Toolbox.Spec,
    toolName: string,
    toolboxID?: string,
    version?: number,
  ): string | undefined {
    const composite = (spec.composites ?? []).find((entry) => `${spec.prefix}_${entry.name}` === toolName)
    if (composite) return composite.name
    const source = spec.sources[0]
    if (!source) return undefined
    if (source.type === "native") return source.tools.some((entry) => entry === toolName) ? toolName : undefined
    if (source.type === "mcp") {
      if (toolboxID === undefined || version === undefined) return undefined
      const snapshot = toolboxSnapshots
        .get(snapshotKey(toolboxID, version))
        ?.find((entry) => entry.toolName === toolName)
      return snapshot ? (snapshot.definition.remoteName ?? snapshot.toolName) : undefined
    }
    return source.operations.find((entry) => `${spec.prefix}_${entry.name}` === toolName)?.name
  }

  function buildCatalogTools(): Catalog.Tool[] {
    const ruleset = ceiling().policy
    const tools: Catalog.Tool[] = []
    for (const head of toolboxHeads.values()) {
      if (head.deletedAt || !head.enabled) continue
      const published = publishedOf(head)
      if (!published) continue
      const source = redactSpec(published.spec, published.ownerID, published.envFallback, {
        toolboxID: head.id,
        users: [published.ownerID],
      }).sources[0]
      if (!source) continue
      let compiledTools: Tool.Info[]
      try {
        compiledTools = compileTools(published.spec, {
          toolboxID: head.id,
          toolboxVersion: published.version,
          ownerID: published.ownerID,
          envFallback: published.envFallback,
        })
      } catch {
        continue
      }
      for (const tool of compiledTools) {
        const risk = tool.risk ?? (tool.readOnly ? "read" : "write")
        const resource =
          source.type === "api" || source.type === "openapi" ? new URL(source.baseUrl).hostname : tool.name
        const pin = tool.pin
        if (!pin) continue
        const composite = (published.spec.composites ?? []).find(
          (entry) => `${published.spec.prefix}_${entry.name}` === tool.name,
        )
        const steps = composite
          ? composite.steps.map((step) => {
              const base = compiledTools.find((candidate) => localNameOf(published.spec, candidate) === step.operation)
              return {
                id: step.id,
                operation: step.operation,
                risk: base?.risk ?? (base && Tool.effectOf(base) === "read" ? "read" : "write"),
              }
            })
          : undefined
        const entry: Catalog.Tool & Pick<Tool.Info, "annotations" | "outputSchema"> = {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
          strict: tool.strict ?? true,
          ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
          ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
          source: {
            type: "toolbox",
            toolboxID: head.id,
            toolboxVersion: published.version,
            toolboxName: head.name,
            sourceID: pin.sourceID,
          },
          version: published.version,
          risk,
          category: tool.category ?? published.spec.category,
          pin,
          permission: {
            default: Tool.effectOf(tool) === "read" ? "allow" : "ask",
            patterns: permissionPatterns(ruleset, tool.name, resource),
          },
          ...(steps === undefined ? {} : { steps }),
        }
        tools.push(entry)
      }
    }
    return tools.toSorted((a, b) => a.name.localeCompare(b.name))
  }

  function permissionPatterns(ruleset: Permission.Ruleset, toolName: string, resource: string) {
    const patterns: Catalog.Tool["permission"]["patterns"] = []
    for (const key of [toolName, "*"]) {
      const rule = ruleset[key]
      if (rule === undefined) continue
      if (typeof rule === "string") patterns.push({ tool: key, pattern: "*", action: rule })
      else {
        for (const [pattern, action] of Object.entries(rule)) {
          if (PermissionPolicy.matches(pattern, resource)) patterns.push({ tool: key, pattern, action })
        }
      }
    }
    return patterns
  }

  async function startToolboxMcpVersion(head: ToolboxStore.HeadRecord, version: number, spec: Toolbox.Spec) {
    const found = mcpSourceOf(spec)
    if (!found) return
    await mcp.start(mcpTargetOf(spec, found.source, head, version))
  }

  async function reconnectToolboxMcpFor(toolboxID: string, skipVersion?: number) {
    const head = toolboxHeads.get(toolboxID)
    if (!head || head.deletedAt) return
    await Promise.all(
      versionsOf(toolboxID).flatMap((version) => {
        if (version.version === skipVersion || isHeld(version)) return []
        const found = mcpSourceOf(version.spec)
        if (!found) return []
        return [mcp.start(mcpTargetOf(version.spec, found.source, { ...version, apps: head.apps }, version.version))]
      }),
    )
  }

  async function reconnectToolboxMcp() {
    await Promise.all(
      [...toolboxHeads.values()].filter((head) => !head.deletedAt).map((head) => reconnectToolboxMcpFor(head.id)),
    )
  }

  async function closeToolboxMcp(toolboxID: string) {
    await Promise.all(
      versionsOf(toolboxID).flatMap((version) => {
        const found = mcpSourceOf(version.spec)
        return found ? [mcp.close(mcpSourceKey(toolboxID, version.version, found.source.id))] : []
      }),
    )
  }

  /** What an Agent Plugin import needs: the draft it wrote before, a dry run, and a save that connects to nothing. */
  const imports = {
    target(toolboxID: string) {
      const head = activeHead(toolboxID)
      const draft = head && draftOf(head)
      return head && draft ? { spec: draft.spec, revision: head.draftVersion } : undefined
    },
    check: importCheck,
    save: (spec: Toolbox.Spec, previous: { id: string; revision: number } | undefined, actor: Auth.Actor) =>
      serialize(async (): Promise<Builder.SavedToolbox | undefined> => {
        if (!previous) return saveToolbox(spec, undefined, actor, true)
        const head = activeHead(previous.id)
        if (!head) return undefined
        requireMaintain(head, actor)
        return saveToolbox({ ...spec, expectedDraftVersion: previous.revision }, head, actor, true)
      }),
  }

  /**
   * What an Agent Plugin export needs of one toolbox the actor can read: the published build, and every secret value
   * that must not appear in it. Undefined when the actor cannot see the toolbox; no `spec` when nothing is published.
   */
  const exports = {
    async published(id: string, version: number | undefined, actor: Auth.Actor) {
      const head = activeHead(id)
      if (!head || !canReadHead(head, actor) || hidden?.(id, actor)) return undefined
      const build = version ?? head.publishedVersion
      const record = versionsOf(id).find((entry) => entry.version === build && entry.status === "published")
      if (!record || record.yankedAt) return { name: head.name }
      await refreshConnections()
      const scope = { toolboxID: id, users: [record.ownerID, actor.id] }
      const secretValues = [
        ...knownSecrets(record.spec, record.ownerID, record.envFallback, scope),
        ...[record.ownerID, actor.id].flatMap((userID) => (userID ? secrets.valuesFor(userID) : [])),
      ]
      return { name: record.spec.name, version: record.version, spec: structuredClone(record.spec), secretValues }
    },
  }

  const toolboxes: Builder.Info["toolboxes"] & { maintainerIDs(id: string): string[] } = {
    maintainerIDs: (id) => {
      const head = toolboxHeads.get(id)
      return head ? maintainersOf(head) : []
    },
    list: (actor) =>
      [...toolboxHeads.values()]
        .filter((head) => !head.deletedAt && (!actor || (canReadHead(head, actor) && !hidden?.(head.id, actor))))
        .map(summarizeToolbox)
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    get: (id, actor) => {
      const head = activeHead(id)
      if (head && actor && hidden?.(id, actor)) return undefined
      return head && (!actor || canReadHead(head, actor)) ? detailOf(head) : undefined
    },
    create: (input, actor) => serialize(() => saveToolbox(input, undefined, actor)),
    update: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        requireMaintain(head, actor)
        return saveToolbox(input, head, actor)
      }),
    fork: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head || !canReadHead(head, actor)) return undefined
        return forkToolbox(head, input, actor)
      }),
    maintainers: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        requireMaintain(head, actor)
        const parsed = Toolbox.MaintainersInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const maintainers = [...new Set(parsed.data.maintainers)]
        const next: ToolboxStore.HeadRecord = {
          ...head,
          visibility: parsed.data.visibility,
          updatedAt: new Date().toISOString(),
        }
        await toolboxStore.saveMaintainers(next, maintainers)
        toolboxHeads.set(id, next)
        toolboxMaintainers.set(id, maintainers)
        return { detail: detailOf(next) }
      }),
    setApps: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        if (!Access.isAdmin(actor)) throw new Access.ForbiddenError("Only an admin may turn MCP apps on or off")
        const parsed = McpApp.Settings.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const hosts = [...new Set(parsed.data.hosts)]
        const errors = hosts.flatMap((host, index) => {
          const problem = McpApp.hostProblem(host, options.apps?.forbiddenHosts)
          return problem ? [{ path: ["hosts", index], message: problem }] : []
        })
        if (errors.length) return { errors }
        const apps = { enabled: parsed.data.enabled, hosts }
        await toolboxStore.saveApps(id, apps)
        const next = { ...head, apps }
        toolboxHeads.set(id, next)
        const published = publishedOf(next)
        await deps.recordConfig(
          "config.toolbox.apps_changed",
          actor.id,
          id,
          published?.version ?? null,
          published?.hash ?? null,
          [],
        )
        // The server is told whether apps are shown when a connection opens.
        for (const version of new Set([next.draftVersion, next.publishedVersion])) {
          if (version !== null) await reconnectToolboxMcpFor(id, version)
        }
        refresh()
        return { detail: detailOf(next) }
      }),
    app: async (id, hash) => {
      const head = activeHead(id)
      if (!head?.apps?.enabled) return undefined
      const record = versionsOf(id)
        .toReversed()
        .flatMap((version) => Object.values(version.apps ?? {}))
        .find((entry) => entry.hash === hash)
      const html = record && (await toolboxStore.appResource(id, hash))
      return html === undefined
        ? undefined
        : {
            name: publishedOf(head)?.spec.name ?? draftOf(head)!.spec.name,
            html,
            declared: record!.csp ?? { connectDomains: [], resourceDomains: [] },
            hosts: head.apps.hosts,
          }
    },
    appResource: async (id, hash, actor) => {
      const head = activeHead(id)
      if (!head || !canReadHead(head, actor) || hidden?.(head.id, actor)) return undefined
      const html = await toolboxStore.appResource(id, hash)
      return html === undefined ? undefined : { html }
    },
    remove: (id, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return false
        requireMaintain(head, actor)
        const users = [
          ...new Set([
            ...[...deps.agents()].filter((spec) => spec.tools.some((ref) => "toolbox" in ref && ref.toolbox === id)),
            ...releaseUsersOf(id),
          ]),
        ]
        if (users.length) return inUse(["id"], "Used by", users)
        const now = new Date().toISOString()
        const removed = { ...head, deletedAt: now, updatedAt: now }
        await toolboxStore.remove(removed)
        toolboxHeads.set(id, removed)
        await removeToolboxConnections(id, actor.id)
        await closeToolboxMcp(id)
        refresh()
        return true
      }),
    validate: (id) => {
      const head = activeHead(id)
      return head && validateToolbox(head)
    },
    test: async (id, input, actor) => {
      const head = activeHead(id)
      if (!head) return undefined
      requireMaintain(head, actor)
      return testToolbox(head, input, actor)
    },
    testSource: async (id, input, actor) => {
      const head = activeHead(id)
      if (!head) return undefined
      requireMaintain(head, actor)
      return testMcpSource(head, input, actor)
    },
    publish: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireAdmin(actor)
        if (!Access.canDirectPublish(head.ownerID, actor))
          return {
            errors: [{ path: ["review"], message: "Submit this toolbox for admin review before publishing" }],
          }
        return publishToolbox(head, input, actor)
      }),
    versions: (id, actor) => {
      const head = activeHead(id)
      return head && (!actor || canReadHead(head, actor)) ? versionsOf(id).map(toVersionSummary) : undefined
    },
    version: (id, version, actor) => {
      const head = activeHead(id)
      if (!head || (actor && !canReadHead(head, actor))) return undefined
      const record = versionsOf(id).find((entry) => entry.version === version)
      return record && versionDetail(record)
    },
    reviews: (id, actor) => {
      const head = activeHead(id)
      return head && (!actor || canReadHead(head, actor)) ? summariesOfReviews(id) : undefined
    },
    rollback: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireAdmin(actor)
        if (!Access.canDirectPublish(head.ownerID, actor))
          return {
            errors: [
              {
                path: ["review"],
                message:
                  "Only an admin acting on a legacy or own toolbox may roll back; contributor-owned toolboxes require review",
              },
            ],
          }
        return rollbackToolbox(head, input)
      }),
    deprecate: (id, version, actor) => serialize(() => changeLifecycle(id, version, "deprecate", actor)),
    yank: (id, version, actor) => serialize(() => changeLifecycle(id, version, "yank", actor)),
    undeprecate: (id, version, actor) => serialize(() => changeLifecycle(id, version, "undeprecate", actor)),
    import: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        requireMaintain(head, actor)
        return importToolbox(head, input, actor)
      }),
    sync: syncToolbox,
    syncSource: (id, sourceID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        requireMaintain(head, actor)
        return syncSourceToolbox(head, sourceID, input, actor)
      }),
    submit: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        requireMaintain(head, actor)
        return submitToolbox(head, input, actor)
      }),
    approve: (id, reviewID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireDecide(actor)
        return approveToolbox(head, reviewID, input, actor)
      }),
    reject: (id, reviewID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        Access.requireDecide(actor)
        return rejectToolbox(head, reviewID, input, actor)
      }),
    reviewQueue: async (query, actor) => {
      Access.requireAdmin(actor)
      return [...toolboxReviews.values()]
        .flat()
        .filter((record) => !query.state || record.state === query.state)
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    },
    changes: (id, query = {}, actor) => {
      const head = activeHead(id)
      if (!head || (actor && !canReadHead(head, actor))) return undefined
      return changesOf(id)
        .filter((change) => !query.state || change.state === query.state)
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
        .map((change) => toChangeRequest(change, actor))
    },
    change: (id, changeID, actor) => {
      const head = activeHead(id)
      if (!head || (actor && !canReadHead(head, actor))) return undefined
      const change = changeByID(id, changeID)
      return change && toChangeRequest(change, actor)
    },
    openChange: (id, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return openChangeRequest(head, input, actor)
      }),
    updateChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return updateChangeRequest(head, changeID, input, actor)
      }),
    submitChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return submitChangeRequest(head, changeID, input, actor)
      }),
    approveChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return approveChangeRequest(head, changeID, input, actor)
      }),
    rejectChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return rejectChangeRequest(head, changeID, input, actor)
      }),
    rebaseChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head) return undefined
        return rebaseChangeRequest(head, changeID, input, actor)
      }),
    runChecks: (id, changeID, input, actor) =>
      serialize(async () => {
        const head = activeHead(id)
        if (!head || !canReadHead(head, actor)) return undefined
        requirePropose(head, actor)
        const change = changeByID(id, changeID)
        if (!change) return undefined
        const parsed = Toolbox.CheckInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        // Write and destructive saved tests run only when a maintainer confirms the previewed token.
        if (parsed.data.confirm || parsed.data.confirmationToken !== undefined) requireMaintain(head, actor)
        const base = versionsOf(head.id).find((entry) => entry.version === change.baseVersion)
        const baseSource = base?.spec.sources.find((source): source is Toolbox.ApiSource => source.type === "api")
        const baseSecrets = new Set(baseSource?.credentials.map((credential) => credential.secret) ?? [])
        const scope = changeScope(head.id, [head.ownerID, change.authorID, actor.id])
        const spec = redactSpec(change.spec, head.ownerID, head.envFallback, scope)
        const values = knownSecrets(change.spec, head.ownerID, head.envFallback, scope)
        const testUserID = actor.role === "admin" ? null : actor.id
        const testAuthModes = Object.fromEntries(
          (spec.auth ?? []).map((scheme) => [
            scheme.id,
            actor.role === "admin" ? ("shared" as const) : ("per-user" as const),
          ]),
        )
        const checks = await ToolboxChecks.runChecks(spec, {
          revision: change.revision,
          hash: change.hash,
          confirm: parsed.data.confirm,
          ...(parsed.data.confirmationToken === undefined ? {} : { confirmationToken: parsed.data.confirmationToken }),
          actorID: actor.id,
          confirmations,
          confirmationTtlMs,
          knownSecrets: values,
          resolveSecret: (name) => {
            if (!baseSecrets.has(name))
              throw new Tool.Error(
                `Secret '${name}' is not part of the base published version; change checks only resolve its secrets.`,
              )
            return resolveSecretValue(name, head.ownerID, head.envFallback, head.id)
          },
          ...(spec.auth?.length
            ? {
                resolveAuth: (scheme: Toolbox.AuthScheme) =>
                  resolveAuthValue(scheme, {
                    toolboxID: head.id,
                    toolboxVersion: change.baseVersion,
                    ownerID: head.ownerID,
                    envFallback: head.envFallback,
                    authModes: testAuthModes,
                    userID: testUserID,
                  }),
              }
            : {}),
          approvedOrigin: baseSource ? urlOrigin(baseSource.baseUrl) : null,
          approvedInternalHosts: approvedInternalHosts(),
          gate,
        })
        return redactData(checks, change.spec, head.ownerID, head.envFallback, scope)
      }),
  }
  /** Native tools stay visible. Other tools follow toolbox read access. No actor keeps the unfiltered list for internal callers. */
  function catalogVisible(tool: Catalog.Tool, actor?: Auth.Actor) {
    if (!actor) return true
    const head = toolboxHeads.get(tool.source.toolboxID)
    if (!head || head.deletedAt) return false
    const published = publishedOf(head)
    if (published?.spec.sources[0]?.type === "native") return true
    return canReadHead(head, actor)
  }
  const catalogTools: Builder.Info["catalogTools"] = (query = {}, actor) =>
    filterCatalogTools(
      buildCatalogTools().filter((tool) => catalogVisible(tool, actor)),
      query,
    )
  const catalogCategories: Builder.Info["catalogCategories"] = (actor) => {
    const grouped = Map.groupBy(
      buildCatalogTools().filter((tool) => catalogVisible(tool, actor)),
      (tool) => tool.category,
    )
    return [...grouped]
      .map(([name, tools]) => ({ name, count: tools.length }))
      .toSorted((left, right) => left.name.localeCompare(right.name))
  }
  const auditToolboxCalls: Builder.Info["auditToolboxCalls"] = async (query = {}) => {
    await refreshConnections()
    const runUsers = new Map<string, string | null>()
    for (const run of await options.runs.list(10_000)) runUsers.set(run.id, run.userID ?? null)
    return AuditReport.toolboxCalls(
      options.runs,
      query,
      (call) => {
        if (!call.toolboxID || call.toolboxVersion === undefined) return redactionValues()
        const version = versionsOf(call.toolboxID).find(
          (entry) => entry.version === call.toolboxVersion && entry.status === "published",
        )
        return version
          ? knownSecrets(version.spec, version.ownerID, version.envFallback, {
              toolboxID: call.toolboxID,
              users: [runUsers.get(call.runID)],
            })
          : redactionValues()
      },
      (agentID, run) => !!deps.isPersonal?.(agentID) || !!deps.isSealed?.({ ...run, agentID }),
    )
  }
  const auditToolboxLifecycle: Builder.Info["auditToolboxLifecycle"] = () => structuredClone(lifecycleAudit)

  return {
    toolboxes,
    imports,
    exports,
    catalogTools,
    catalogCategories,
    auditToolboxCalls,
    auditToolboxLifecycle,
    toolboxVersions,
    toolboxHeads,
    maintainerIDs: (id: string) => {
      const head = toolboxHeads.get(id)
      return head ? maintainersOf(head) : []
    },
    reconnectToolboxMcp,
    reviewRecords: () => [...toolboxReviews.values()].flat(),
    changeRecords: () => [...toolboxChangeRequests.values()],
    decideVersion: (
      id: string,
      version: number,
      action: "approve" | "reject",
      note: string | null,
      actor: Auth.Actor,
    ) => serialize(() => decideVersion(id, version, action, note, actor)),
    /** Who built what a review would publish, for the approval queue. */
    reviewContributors: (review: ToolboxReview.Record): string[] => {
      const head = toolboxHeads.get(review.toolboxID)
      if (!head) return []
      if (review.changeID) {
        const change = toolboxChangeRequests.get(review.changeID)
        return change ? contributorsOfChange(head.id, change) : []
      }
      const draft = versionsOf(head.id).find((entry) => entry.version === review.version)
      return draft ? governanceOfDraft(head, draft, review.submitterID).contributors : []
    },
    /** Every published version of the toolboxes that are not deleted, with who built it. */
    publishedVersions: () =>
      [...toolboxHeads.values()]
        .filter((head) => !head.deletedAt)
        .flatMap((head) =>
          versionsOf(head.id)
            .filter((entry) => entry.status === "published")
            .map((record) => ({
              record,
              name: head.name,
              live: record.version === head.publishedVersion,
              contributors: contributorsOfVersion(record),
            })),
        ),
    prepareReload,
    secretValuesForPins,
    runSecretValues,
    semverOf,
    versionsOf,
    canReadHead,
    activeHead,
    publishedOf,
    draftOf,
    detailOf,
    saveToolbox,
    toolboxCatalog,
    toolboxVersionCatalog,
    recoverPins,
    operationNameForPin,
  }
}
