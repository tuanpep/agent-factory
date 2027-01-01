export * as RegistryItems from "./registry-items"

import { AgentSpec } from "@xone/agent/agent-spec"
import { Guard } from "@xone/agent/guard"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Redact } from "@xone/agent/redact"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Change } from "@xone/contracts/change"
import { Id } from "@xone/contracts/id"
import { Manifest } from "@xone/contracts/manifest"
import type { Permission } from "@xone/contracts/permission"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import { Access } from "./access"
import type { AgentTests } from "./agent-tests"
import { AgentTestStore } from "./agent-test-store"
import type { Builder } from "./builder"
import { Definitions } from "./domains/definitions"
import {
  conflictFields,
  fieldErrorsFromFindings,
  inUse,
  isActor,
  type StaticFinding,
  toRegistryCheck,
  type WebhookFact,
  zodErrors,
} from "./domains/shared"
import { Extract } from "./extract"
import { FileStore } from "./file-store"
import { SkillFiles } from "./file-store/skill-files"
import { Hash } from "./hash"
import { ManifestExport } from "./manifest-export"
import { ManifestImport } from "./manifest-import"
import { PluginExport } from "./plugin-export"
import { PluginImport } from "./plugin-import"
import { RegistryStore } from "./registry-store"
import type { ReleaseRule } from "./release-rule"
import { Revision } from "./revision"
import { ToolboxChanges } from "./toolbox-changes"
import { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError
type Conflict<T> = Builder.Conflict<T>
type SavedItem = Builder.SavedItem
type SavedRegistryChange = Builder.SavedRegistryChange

/** Everything the registry items need from the Builder. Functions are read at call time, so state stays live. */
export interface Input {
  /** The registry store as the Builder tracks it, so other processes follow its writes. */
  store: RegistryStore.Store
  files: FileStore.Store
  userName?: Builder.Options["userName"]
  settings: () => Settings.Info
  /** The registry policy that is the ceiling, if one is. */
  ceilingID: () => string | null
  /** The effective ceiling every policy must stay within. */
  ceiling: () => { policy: Permission.Ruleset }
  promptMaxChars: () => number
  workspaces: () => Workspaces.Service
  /** A Studio-managed model provider, and why its key cannot be used. */
  provider: (id: string) => { info: { name: string; models: readonly string[] } } | undefined
  providerKeyError: (id: string) => string | undefined
  /** Agents that reference an item now. */
  usersOf: (id: string) => AgentSpecContract.Info[]
  /** Agents whose published releases use an item. */
  releaseUsersOf: (id: string) => { name: string }[]
  /** A personal agent is left out of usage lists: nobody but its owner learns of it. */
  isPersonal?: (agentID: string) => boolean
  compileGuardrail: (item: Registry.Of<"guardrail">, version: number) => Guard.Guard
  redactionValues: () => string[]
  listCases: AgentTestStore.Store["listCases"]
  runCase: ReturnType<typeof AgentTests.create>["runCase"]
  emitWebhook: (fact: WebhookFact) => Promise<void>
  /** Refuses a contributor approving their own change once governance is enforced. */
  requireSecondPerson: ReleaseRule.Service["requireSecondPerson"]
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
  /** The Builder's write queue, shared so item writes never interleave with other writes. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  refresh: () => void
  recompileLabelFollowers: (id: string, label: string) => void
  recompileItemConsumers: (id: string) => void
  /** Where a manifest import lands, by workspace. */
  importTarget: <T extends { id: string }>(
    kind: "registry",
    existing: T | undefined,
    byID: boolean,
    actor: Auth.Actor | undefined,
  ) => { existing?: T; workspaceID: string; taken?: boolean }
}

export async function create(deps: Input) {
  const {
    store,
    usersOf,
    releaseUsersOf,
    ceiling,
    promptMaxChars,
    compileGuardrail,
    redactionValues,
    emitWebhook,
    serialize,
    refresh,
    recompileLabelFollowers,
    recompileItemConsumers,
    importTarget,
  } = deps
  /** Every stored item as compiling reads it. */
  const maps = await Definitions.registry(store)
  const { items, itemRevisions, itemMaintainers, itemHistory, itemVersions, deprecatedVersions } = maps
  const { registryChanges, labelGates } = maps
  const withItemRevision = (item: Registry.Item, revision: number): Registry.Item =>
    ({ ...item, revision }) as Registry.Item

  const registry: Builder.Info["registry"] = {
    list: (query = {}, actor?: Auth.Actor) =>
      [...items.values()]
        .filter(
          (item) =>
            (!query.kind || item.kind === query.kind) &&
            (!query.category || item.category === query.category) &&
            (!actor || deps.workspaces().visible("registry", [item.id], actor, query.workspaceID).includes(item.id)),
        )
        .map(({ id, kind, name, category, description, updatedAt }) => ({
          id,
          kind,
          name,
          category,
          description,
          maintainers: itemMaintainerInfos(id),
          updatedAt,
        })),
    get: (id, actor?: Auth.Actor) => {
      const item = items.get(id)
      if (item && actor && deps.workspaces().hides("registry", id, actor)) return undefined
      return item ? itemView(item) : undefined
    },
    create: (input, actor) =>
      serialize(async () => {
        if (actor) {
          if (!deps.workspaces().enforced()) Access.requireRegistryAdmin(actor)
          else deps.workspaces().creationWorkspace(actor)
        }
        return saveItem(input, undefined, actor)
      }),
    update: (id, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        if (actor) requireItemMaintainer(id, actor)
        return saveItem(input, item, actor)
      }),
    versions: async (id) => {
      const item = items.get(id)
      if (!item) return undefined
      return (await store.versions(id)).map(itemVersionSummary)
    },
    version: async (id, version) => {
      const item = items.get(id)
      if (!item) return undefined
      const record = await store.version(id, version)
      return record && itemVersion(record)
    },
    diff: async (id, from, to) => {
      const item = items.get(id)
      if (!item) return undefined
      const [before, after] = await Promise.all([store.version(id, from), store.version(id, to)])
      if (!before || !after) return undefined
      return Revision.diffItem(item.kind, before.spec, after.spec)
    },
    publish: (id, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        const raw: unknown = input
        const directActor = isActor(raw) ? raw : undefined
        const actualActor = actor ?? directActor
        if (actualActor) requireItemMaintainer(id, actualActor)
        const parsed = Registry.PublishInput.safeParse(directActor || raw === undefined ? {} : raw)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        if (
          parsed.data.expectedDraftRevision !== undefined &&
          parsed.data.expectedDraftRevision !== itemRevisions.get(id)
        ) {
          return {
            conflict: {
              fields: conflictFields("The registry item changed in storage; reload and retry."),
              current: items.get(id),
            },
          }
        }
        const published = await publishCurrent(item, {
          author: actualActor?.id ?? "system",
          changelog: parsed.data.changelog ?? null,
          forcePromote: true,
        })
        if (!published.ok) return { conflict: published.conflict }
        refresh()
        return { version: itemVersion(published.record) }
      }),
    deprecate: (id, version, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        const raw: unknown = input
        const directActor = isActor(raw) ? raw : undefined
        const actualActor = actor ?? directActor
        if (actualActor) requireItemMaintainer(id, actualActor)
        const parsed = Registry.DeprecateInput.safeParse(directActor ? {} : (raw ?? {}))
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const existing = itemHistory.get(id)?.get(version)
        if (!existing) return undefined
        let record
        try {
          record = await store.deprecate(id, version, {
            actor: actualActor?.id ?? "system",
            ...(parsed.data.reason === undefined ? {} : { reason: parsed.data.reason }),
          })
        } catch {
          return undefined
        }
        if (!record) return undefined
        itemHistory.get(id)?.set(version, record)
        if (record.deprecated || record.deprecatedAt) deprecatedVersions.set(`${id}:${version}`, true)
        recompileItemConsumers(id)
        return { version: itemVersion(record) }
      }),
    releases: (id) => (items.has(id) ? store.releases(id) : Promise.resolve(undefined)),
    export: (id, query) => ManifestExport.exportItem(manifestItems, id, query),
    import: (input, actor) => serialize(() => importItem(input, actor)),
    checks: (id) => {
      const item = items.get(id)
      if (!item) return undefined
      return itemStaticChecks(item).map(toRegistryCheck)
    },
    promote: (id, label, input, actor) => serialize(() => promoteLabel(id, label, input, actor)),
    getLabelGate: async (id, label) => {
      const item = items.get(id)
      if (!item) return undefined
      const parsed = parseMovableLabel(label)
      if (!parsed.ok) return Registry.LabelGate.parse({})
      return labelGates.get(gateKey(id, parsed.label)) ?? Registry.LabelGate.parse({})
    },
    labelGate: (id, label, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        if (actor) Access.requireAdmin(actor)
        const parsedLabel = parseMovableLabel(label)
        if (!parsedLabel.ok) return { errors: [{ path: ["label"], message: parsedLabel.message }] }
        const parsed = Registry.LabelGate.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        await store.saveLabelGate({ itemID: id, label: parsedLabel.label, gate: parsed.data })
        labelGates.set(gateKey(id, parsedLabel.label), parsed.data)
        return parsed.data
      }),
    remove: (id, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return false
        if (actor) requireItemMaintainer(id, actor)
        if (deps.ceilingID() === id) return { errors: [{ path: ["id"], message: "It is the policy ceiling" }] }
        if (deps.settings().guardrails.includes(id))
          return { errors: [{ path: ["id"], message: "Used by the platform guardrails" }] }
        const users = [...new Set([...usersOf(id), ...releaseUsersOf(id)])]
        if (users.length) return inUse(["id"], "Used by", users)
        const skillFiles =
          item.kind === "skill"
            ? [
                ...item.spec.files,
                ...(await store.versions(id)).flatMap((version) => SkillFiles.fromSnapshot(version.spec)),
              ]
            : []
        await store.remove(id)
        items.delete(id)
        itemRevisions.delete(id)
        itemHistory.delete(id)
        itemVersions.delete(id)
        itemMaintainers.delete(id)
        for (const [changeID, change] of registryChanges) if (change.itemID === id) registryChanges.delete(changeID)
        for (const key of [...labelGates.keys()]) if (key.startsWith(`${id}\0`)) labelGates.delete(key)
        if (item.kind === "skill") await releaseUnreferencedFiles(skillFiles)
        refresh()
        return true
      }),
    usage(id) {
      const item = items.get(id)
      if (!item) return undefined
      const labels = item.labels ?? {}
      const production = labels[Registry.DEFAULT_LABEL]
      return {
        agents: usersOf(id)
          .filter((spec) => !deps.isPersonal?.(spec.id))
          .map((spec) => {
            const ref = usageRefOf(spec, id)
            const resolvedVersion = resolvedVersionOf(item, id, ref)
            const versionsBehind =
              production !== undefined && resolvedVersion !== null ? Math.max(0, production - resolvedVersion) : 0
            return { id: spec.id, name: spec.name, ref, resolvedVersion, versionsBehind }
          }),
        ceiling: deps.ceilingID() === id,
        ...(deps.settings().guardrails.includes(id) ? { platform: true } : {}),
      }
    },
    async testGuardrail(id, input) {
      const item = items.get(id)
      if (item?.kind !== "guardrail") return undefined
      const guard = compileGuardrail(item, itemVersions.get(item.id) ?? 1)
      const outcome = await Guard.evaluate([guard], {
        stage: input.stage ?? "output",
        content: input.content,
        runID: "test",
      })
      const values = redactionValues()
      return values.length ? (Redact.value(outcome, values) as typeof outcome) : outcome
    },
    categories(actor, workspaceID) {
      const shown = deps.workspaces().scoped("registry", [...items.values()], (item) => item.id, actor, workspaceID)
      const grouped = Map.groupBy(shown, (item) => item.category)
      return [...grouped]
        .map(([name, members]) => ({
          name,
          counts: Object.fromEntries(
            [...Map.groupBy(members, (item) => item.kind)].map(([kind, list]) => [kind, list.length]),
          ),
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
    },
    upload: (id, upload, actor) =>
      serialize(async () => {
        const skill = items.get(id)
        if (skill && actor) requireItemMaintainer(id, actor)
        if (skill?.kind !== "skill") return undefined
        if (skill.spec.files.some((file) => file.name.toLowerCase() === upload.name.toLowerCase()))
          return { errors: [{ path: ["name"], message: `The skill already has a file named '${upload.name}'` }] }
        // An imported skill has folders, so a new name must not clash with one of them.
        const names = [...skill.spec.files.map((file) => file.name), upload.name]
        const issue = Manifest.skillFileIssues(names).find((entry) => entry.index === names.length - 1)
        if (issue) return { errors: [{ path: ["name"], message: issue.message }] }
        // Extract first: a file the model cannot read is stored nowhere.
        const text = await Extract.text(upload.bytes, upload.name).catch((cause: unknown) => cause as Error)
        if (text instanceof Error) return { errors: [{ path: ["file"], message: text.message }] }
        const file = {
          id: Id.create("file"),
          name: upload.name,
          contentType: upload.contentType,
          size: upload.bytes.byteLength,
          chars: text.length,
          uploadedAt: new Date().toISOString(),
        }
        await SkillFiles.put(deps.files, file, upload.bytes, text)
        const replaced = await replaceItem(
          { ...skill, spec: { ...skill.spec, files: [...skill.spec.files, file] } },
          actor,
        )
        if (!replaced.ok) {
          await releaseUnreferencedFiles([file])
          return "errors" in replaced ? { errors: replaced.errors } : { conflict: replaced.conflict }
        }
        return { file }
      }),
    async download(id, fileID) {
      const file = fileOf(id, fileID)
      const blob = file && (await deps.files.get(SkillFiles.keys(file)[0]))
      return file && blob ? { file, blob } : undefined
    },
    async fileText(id, fileID) {
      const file = fileOf(id, fileID)
      return file ? (await deps.files.get(SkillFiles.keys(file)[1]))?.text() : undefined
    },
    removeFile: (id, fileID, actor) =>
      serialize(async () => {
        const skill = items.get(id)
        if (skill && actor) requireItemMaintainer(id, actor)
        const file = fileOf(id, fileID)
        if (skill?.kind !== "skill" || !file) return false
        const replaced = await replaceItem(
          {
            ...skill,
            spec: { ...skill.spec, files: skill.spec.files.filter((entry) => entry.id !== fileID) },
          },
          actor,
        )
        if (!replaced.ok) return "errors" in replaced ? false : { conflict: replaced.conflict }
        await releaseUnreferencedFiles([file])
        return true
      }),
    maintainers: (id, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        requireItemMaintainer(id, actor)
        const parsed = Registry.MaintainersInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        await saveItemMaintainers(id, parsed.data.maintainers)
        return { item: itemView(item) }
      }),
    changes: (id, query = {}) => {
      const item = items.get(id)
      if (!item) return undefined
      return registryChangesOf(id)
        .filter((change) => !query.state || change.state === query.state)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map(toRegistryChange)
    },
    change: (id, changeID) => {
      if (!items.has(id)) return undefined
      const change = registryChangeByID(id, changeID)
      return change && toRegistryChange(change)
    },
    openChange: (id, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return openRegistryChange(item, input, actor)
      }),
    updateChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return updateRegistryChange(item, changeID, input, actor)
      }),
    submitChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return submitRegistryChange(item, changeID, input, actor)
      }),
    approveChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return approveRegistryChange(item, changeID, input, actor)
      }),
    rejectChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return rejectRegistryChange(item, changeID, input, actor)
      }),
    rebaseChange: (id, changeID, input, actor) =>
      serialize(async () => {
        const item = items.get(id)
        if (!item) return undefined
        return rebaseRegistryChange(item, changeID, input, actor)
      }),
  }

  const manifestItems: ManifestExport.ItemSource = {
    item: (id) => items.get(id),
    versions: (id) => store.versions(id),
    version: (id, version) => store.version(id, version),
    file: async (file) => {
      const blob = await deps.files.get(SkillFiles.keys(file)[0])
      return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined
    },
  }

  function itemMaintainerInfos(itemID: string): Registry.Maintainer[] {
    return (itemMaintainers.get(itemID) ?? []).map((id) => ({
      id: id as Registry.Maintainer["id"],
      name: deps.userName?.(id) ?? id,
    }))
  }

  function itemView(item: Registry.Item): Registry.Item {
    return { ...item, maintainers: itemMaintainerInfos(item.id) } as Registry.Item
  }

  function requireItemMaintainer(itemID: string, actor: Auth.Actor): void {
    if (deps.workspaces().hides("registry", itemID, actor)) throw new Access.ForbiddenError("Workspace role required")
    deps.workspaces().requireBuilder("registry", itemID, actor)
    Access.requireItemMaintainer(itemMaintainers.get(itemID) ?? [], actor)
  }

  async function saveItemMaintainers(itemID: string, maintainers: readonly string[]): Promise<void> {
    const unique = [...new Set(maintainers)]
    await store.saveMaintainers(itemID, unique)
    itemMaintainers.set(itemID, unique)
  }

  async function reloadRegistryChanges(): Promise<void> {
    registryChanges.clear()
    for (const change of await store.changeRequests()) registryChanges.set(change.id, change)
  }

  function registryChangesOf(itemID: string): RegistryStore.ChangeRequestRecord[] {
    return [...registryChanges.values()].filter((change) => change.itemID === itemID)
  }

  function registryChangeByID(itemID: string, changeID: string): RegistryStore.ChangeRequestRecord | undefined {
    const change = registryChanges.get(changeID)
    return change && change.itemID === itemID ? change : undefined
  }

  function toRegistryChange(record: RegistryStore.ChangeRequestRecord): Registry.ChangeRequest {
    return {
      id: record.id as Registry.ChangeRequest["id"],
      itemID: record.itemID,
      baseVersion: record.baseVersion,
      revision: record.revision,
      state: record.state,
      title: record.title,
      description: record.description,
      spec: structuredClone(record.spec),
      hash: record.hash,
      authorID: record.authorID as Registry.ChangeRequest["authorID"],
      authorName: record.authorName,
      review: record.review ? structuredClone(record.review) : null,
      ...(record.conflicts === undefined ? {} : { conflicts: structuredClone(record.conflicts) }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function registryChangeConflict(
    change: RegistryStore.ChangeRequestRecord,
    expectedRevision: number,
  ): SavedRegistryChange | undefined {
    if (change.revision === expectedRevision) return undefined
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${change.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toRegistryChange(change),
      },
    }
  }

  function registryChangeConflictAfterReload(
    itemID: string,
    changeID: string,
    expectedRevision: number,
  ): SavedRegistryChange {
    const latest = registryChangeByID(itemID, changeID)
    if (!latest) return { errors: [{ path: ["changeID"], message: `Unknown change request '${changeID}'` }] }
    return {
      conflict: {
        fields: [
          {
            path: ["expectedRevision"],
            message: `Change request is at revision ${latest.revision}; expected ${expectedRevision}`,
          },
        ],
        current: toRegistryChange(latest),
      },
    }
  }

  async function persistRegistryChange(
    record: RegistryStore.ChangeRequestRecord,
    expectedRevision?: number,
  ): Promise<RegistryStore.ChangeRequestRecord | undefined> {
    try {
      await store.saveChangeRequest(record, expectedRevision)
    } catch (cause) {
      if (cause instanceof RegistryStore.ConflictError) {
        await reloadRegistryChanges()
        return undefined
      }
      throw cause
    }
    registryChanges.set(record.id, record)
    return record
  }

  function registryInputAtVersion(
    item: Registry.Item,
    record: RegistryStore.VersionRecord,
  ): Registry.Input | undefined {
    const raw = record.spec
    if (item.kind === "skill") {
      const body = typeof raw.body === "string" ? raw.body : ""
      const description = typeof raw.description === "string" ? raw.description : item.description
      const parsed = Registry.Input.safeParse({
        kind: "skill",
        name: item.name,
        category: item.category,
        description,
        spec: { body },
      })
      return parsed.success ? parsed.data : undefined
    }
    const parsed = Registry.Input.safeParse({
      kind: item.kind,
      name: item.name,
      category: item.category,
      description: item.description,
      spec: raw,
    })
    return parsed.success ? parsed.data : undefined
  }

  function itemFromChangeInput(base: Registry.Item, input: Registry.Input): Registry.Item {
    const now = new Date().toISOString()
    const common = {
      id: base.id,
      kind: input.kind,
      name: input.name,
      category: input.category,
      description: input.description,
      createdAt: base.createdAt,
      updatedAt: now,
      revision: base.revision,
      labels: { ...base.labels },
    }
    if (input.kind === "skill") {
      return {
        ...common,
        kind: "skill",
        spec: {
          body: input.spec.body,
          files: base.kind === "skill" ? base.spec.files : [],
          ...(base.kind === "skill" ? Registry.skillTerms(base.spec) : {}),
        },
      } as Registry.Item
    }
    return { ...common, spec: input.spec } as Registry.Item
  }

  function registryChangeErrors(base: Registry.Item, input: Registry.Input): FieldError[] {
    if (input.kind !== base.kind)
      return [{ path: ["kind"], message: `Cannot change '${base.kind}' to '${input.kind}'` }]
    const errors: FieldError[] = []
    const others = [...items.values()].filter((entry) => entry.id !== base.id && entry.kind === input.kind)
    if (others.some((entry) => entry.name.toLowerCase() === input.name.toLowerCase()))
      errors.push({ path: ["name"], message: `A ${input.kind} named '${input.name}' already exists` })
    if (input.kind === "guardrail") errors.push(...guardrailReferenceErrors(input.spec))
    const candidate = itemFromChangeInput(base, input)
    for (const finding of itemStaticChecks(candidate)) {
      if (finding.level === "error") errors.push({ path: finding.path, message: finding.message })
    }
    return errors
  }

  async function openRegistryChange(
    item: Registry.Item,
    rawInput: Registry.OpenChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange> {
    deps.workspaces().requireBuilder("registry", item.id, actor)
    const parsed = Registry.OpenChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const base = itemHistory.get(item.id)?.get(parsed.data.baseVersion)
    if (!base)
      return {
        errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} is not a published version` }],
      }
    const spec = registryInputAtVersion(item, base)
    if (!spec)
      return { errors: [{ path: ["baseVersion"], message: `Version ${parsed.data.baseVersion} cannot be rebuilt` }] }
    const candidate = itemFromChangeInput(item, spec)
    const now = new Date().toISOString()
    const change: RegistryStore.ChangeRequestRecord = {
      id: Id.create("changeRequest"),
      itemID: item.id,
      baseVersion: base.version,
      revision: 1,
      state: "open",
      title: parsed.data.title ?? "",
      description: parsed.data.description ?? "",
      spec,
      hash: Hash.item(candidate),
      authorID: actor.id,
      authorName: actor.name,
      review: null,
      createdAt: now,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(change)
    if (!saved) return { errors: [{ path: ["id"], message: "The change request could not be saved; retry." }] }
    return { change: toRegistryChange(saved) }
  }

  async function updateRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.UpdateChangeInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    deps.workspaces().requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may edit this change request")
    const parsed = Registry.UpdateChangeInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const { expectedRevision: _expected, title, description, ...fields } = parsed.data
    const candidateInput = Registry.Input.safeParse({
      ...fields,
      description: description ?? change.spec.description,
    })
    if (!candidateInput.success) return { errors: zodErrors(candidateInput.error.issues) }
    requireGuardrailAuthor(candidateInput.data, actor)
    const errors = registryChangeErrors(item, candidateInput.data)
    if (errors.length) return { errors }
    const candidate = itemFromChangeInput(item, candidateInput.data)
    const now = new Date().toISOString()
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      revision: change.revision + 1,
      state: change.state === "rejected" ? "open" : change.state,
      title: title === undefined ? change.title : title,
      description: description === undefined ? change.description : description,
      spec: candidateInput.data,
      hash: Hash.item(candidate),
      conflicts: undefined,
      updatedAt: now,
    }
    delete next.conflicts
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function submitRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeSubmitInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    deps.workspaces().requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) throw new Access.ForbiddenError("Only the author may submit this change request")
    const parsed = Registry.ChangeSubmitInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const now = new Date().toISOString()
    const review = Change.Review.parse({
      id: Id.create("changeReview"),
      changeID: change.id,
      version: change.baseVersion,
      hash: change.hash,
      submitterID: actor.id,
      submitterName: actor.name,
      state: "pending",
      note: parsed.data.note ?? null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      revision: change.revision,
      createdAt: now,
      decidedAt: null,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "submitted",
      review,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function approveRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    if (!Access.canDecide(actor)) requireItemMaintainer(item.id, actor)
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    await deps.requireSecondPerson("config.library.approval_refused", actor, item.id, change.baseVersion, change.hash, [
      change.authorID,
    ])
    if (change.authorID === actor.id && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("A maintainer other than the author must approve a change request")
    const parsed = Registry.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be approved` },
        ],
      }
    const review = change.review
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
    const versions = await store.versions(item.id)
    const latest = versions.at(-1)
    if (!latest || change.baseVersion !== latest.version)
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
    requireGuardrailAuthor(change.spec, actor)
    const errors = registryChangeErrors(item, change.spec)
    if (errors.length) return { errors }
    const candidate = itemFromChangeInput(item, change.spec)
    const decisionNote = parsed.data.note ?? null
    const published = await persistItem(candidate, item, {
      author: actor.id,
      ...(decisionNote === null ? {} : { changelog: decisionNote }),
      expectedRevision: itemRevisions.get(item.id),
    })
    if (!published.ok) return { errors: published.conflict.fields }
    const afterVersions = await store.versions(item.id)
    const publishedVersion = afterVersions.at(-1)?.version ?? null
    const now = new Date().toISOString()
    const approvedReview = Change.Review.parse({
      ...review,
      state: "approved",
      decisionNote,
      reviewerID: actor.id,
      reviewerName: actor.name,
      publishedVersion,
      decidedAt: now,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "approved",
      review: approvedReview,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    await deps.recordConfig("config.library.approved", actor.id, item.id, publishedVersion, change.hash, [
      change.authorID,
    ])
    return { change: toRegistryChange(saved) }
  }

  async function rejectRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeDecideInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    if (!Access.canDecide(actor)) requireItemMaintainer(item.id, actor)
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    const parsed = Registry.ChangeDecideInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state !== "submitted")
      return {
        errors: [
          { path: ["state"], message: `Change request is ${change.state}; only submitted changes can be rejected` },
        ],
      }
    const review = change.review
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
    const now = new Date().toISOString()
    const rejected = Change.Review.parse({
      ...review,
      state: "rejected",
      decisionNote: parsed.data.note ?? null,
      reviewerID: actor.id,
      reviewerName: actor.name,
      decidedAt: now,
    })
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      state: "rejected",
      review: rejected,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  async function rebaseRegistryChange(
    item: Registry.Item,
    changeID: string,
    rawInput: Registry.ChangeRebaseInput,
    actor: Auth.Actor,
  ): Promise<SavedRegistryChange | undefined> {
    const change = registryChangeByID(item.id, changeID)
    if (!change) return undefined
    deps.workspaces().requireBuilder("registry", item.id, actor)
    if (change.authorID !== actor.id) requireItemMaintainer(item.id, actor)
    const parsed = Registry.ChangeRebaseInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const stale = registryChangeConflict(change, parsed.data.expectedRevision)
    if (stale) return stale
    if (change.state === "approved" || change.state === "superseded")
      return { errors: [{ path: ["state"], message: `Change request is already ${change.state}` }] }
    const versions = await store.versions(item.id)
    const latest = versions.at(-1)
    if (!latest)
      return { errors: [{ path: ["baseVersion"], message: "The item has no published version to rebase onto" }] }
    const baseRecord = itemHistory.get(item.id)?.get(change.baseVersion)
    if (!baseRecord)
      return { errors: [{ path: ["baseVersion"], message: `Base version ${change.baseVersion} does not exist` }] }
    if (baseRecord.version === latest.version) return { change: toRegistryChange(change) }
    const baseInput = registryInputAtVersion(item, baseRecord)
    const latestInput = registryInputAtVersion(item, latest)
    if (!baseInput || !latestInput)
      return { errors: [{ path: ["baseVersion"], message: "The published version cannot be rebuilt" }] }
    const merged = ToolboxChanges.merge(baseInput, change.spec, latestInput)
    const candidate = itemFromChangeInput(item, merged.spec)
    const now = new Date().toISOString()
    const next: RegistryStore.ChangeRequestRecord = {
      ...change,
      baseVersion: latest.version,
      revision: change.revision + 1,
      spec: merged.spec,
      hash: Hash.item(candidate),
      conflicts: merged.conflicts,
      updatedAt: now,
    }
    const saved = await persistRegistryChange(next, change.revision)
    if (!saved) return registryChangeConflictAfterReload(item.id, changeID, change.revision)
    return { change: toRegistryChange(saved) }
  }

  function gateKey(itemID: string, label: string) {
    return `${itemID}\0${label}`
  }

  /**
   * Movable labels reject the reserved `latest` name (auto-moved on publish in phase 2) and empty/invalid slugs.
   */
  function parseMovableLabel(label: string): { ok: true; label: string } | { ok: false; message: string } {
    const name = label.trim()
    if (!name) return { ok: false, message: "Label is required" }
    if (name === "latest") return { ok: false, message: "The latest label is reserved" }
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name) || name.length > 40)
      return { ok: false, message: "Use letters, digits, - and _, up to 40 characters" }
    return { ok: true, label: name }
  }

  /**
   * Move a label to a published version. When `requireTests` is on, runs every saved test case of agents that use the
   * item against the candidate version; failures refuse the move unless an admin override reason is supplied and
   * recorded on the release audit.
   */
  async function promoteLabel(
    id: string,
    label: string,
    input: Registry.PromoteInput,
    actor?: Auth.Actor,
  ): Promise<SavedItem | undefined> {
    const item = items.get(id)
    if (!item) return undefined
    if (actor) requireItemMaintainer(id, actor)
    const parsedLabel = parseMovableLabel(label)
    if (!parsedLabel.ok) return { errors: [{ path: ["label"], message: parsedLabel.message }] }
    const parsed = Registry.PromoteInput.safeParse(input)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const target = parsed.data
    if (target.override && (!actor || !Access.isAdmin(actor)))
      throw new Access.ForbiddenError("Only an admin may override a failing label gate")
    const history = await store.versions(id)
    if (!history.some((version) => version.version === target.version))
      return {
        errors: [
          {
            path: ["version"],
            message: `The ${item.kind} '${item.name}' has no published version ${target.version}`,
          },
        ],
      }

    const stored = items.get(id)
    const labels = { ...(stored?.labels ?? {}) }
    const previous = labels[parsedLabel.label]
    if (target.expectedVersion !== undefined && previous !== target.expectedVersion) {
      return {
        conflict: {
          fields: conflictFields("The label changed; reload and retry."),
          current: item,
        },
      }
    }

    const gate = labelGates.get(gateKey(id, parsedLabel.label)) ?? Registry.LabelGate.parse({})
    let usedOverride = false
    if (gate.requireTests) {
      const failures = await evaluatePromotionGate(item, target.version, parsedLabel.label)
      if (failures.length) {
        if (!target.override) {
          return {
            errors: [
              {
                path: ["gate"],
                message: `Label '${parsedLabel.label}' requires passing agent tests; ${failures.length} case(s) failed`,
              },
              ...failures.map((failure) => ({
                path: ["gate", "tests"] as FieldError["path"],
                message: failure,
              })),
            ],
          }
        }
        usedOverride = true
      }
    }

    const reason = target.override?.reason ?? target.reason
    let promoted: Registry.Item
    try {
      promoted = await store.promote(id, parsedLabel.label, target.version, {
        actor: actor?.id ?? "system",
        ...(target.expectedVersion === undefined ? {} : { expectedVersion: target.expectedVersion }),
        ...(reason === undefined ? {} : { reason }),
        override: usedOverride,
      })
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<Registry.Item> | undefined
      if (current) items.set(id, current.value)
      recompileLabelFollowers(id, parsedLabel.label)
      return {
        conflict: {
          fields: conflictFields("The label changed in storage; reload and retry."),
          current: current?.value,
        },
      }
    }
    items.set(id, promoted)
    recompileLabelFollowers(id, parsedLabel.label)
    if (previous !== target.version) {
      const action = previous !== undefined && target.version < previous ? "rolled_back" : "promoted"
      const record = history.find((entry) => entry.version === target.version)
      await emitWebhook({
        event: `registry.${action}`,
        action,
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: target.version,
        label: parsedLabel.label,
        hash: record?.hash ?? "missing",
        actor: actor?.id ?? "system",
        ...(previous === undefined ? {} : { from: previous }),
        ...(reason === undefined ? {} : { reason }),
      })
    }
    return { item: itemView(promoted) }
  }

  /**
   * Runs every saved test case of agents that reference the item, compiling each agent draft with the candidate part
   * version pinned. Returns human-readable failure lines (empty when all pass or no cases exist).
   */
  async function evaluatePromotionGate(item: Registry.Item, version: number, label: string): Promise<string[]> {
    if (item.kind === "guardrail") return []
    const kind = item.kind as "skill" | "prompt" | "policy"
    const failures: string[] = []
    for (const agent of usersOf(item.id)) {
      const cases = await deps.listCases(agent.id)
      for (const testCase of cases) {
        const run = await deps.runCase(agent.id, {
          caseID: testCase.id,
          candidate: {
            agent: { draft: true },
            overrides: [{ kind, id: item.id, version, label }],
          },
          model: "scripted",
        })
        if (!run || "errors" in run) {
          failures.push(
            `Agent '${agent.name}' case '${testCase.name}': ${
              run && "errors" in run ? run.errors.map((error) => error.message).join("; ") : "case could not run"
            }`,
          )
          continue
        }
        if (run.status !== "passed") {
          const detail =
            run.status === "error"
              ? (run.error ?? "error")
              : run.results
                  .filter((result) => !result.passed)
                  .map((result) => result.message ?? `assertion ${result.index} failed`)
                  .join("; ") || run.status
          failures.push(`Agent '${agent.name}' case '${testCase.name}': ${detail}`)
        }
      }
    }
    return failures
  }

  function itemVersionSummary(record: RegistryStore.VersionRecord): Registry.VersionSummary {
    return {
      itemID: record.itemID,
      version: record.version,
      hash: record.hash,
      changelog: record.changelog,
      author: record.author,
      createdAt: record.createdAt,
      ...(record.deprecated || record.deprecatedAt ? { deprecated: true } : {}),
    }
  }

  function itemVersion(record: RegistryStore.VersionRecord): Registry.Version {
    return { ...itemVersionSummary(record), spec: structuredClone(record.spec) }
  }

  /**
   * Creates an item, or replaces `previous`. Agents using the item are recompiled; one that no longer compiles reports
   * why through `agents.get`.
   */
  async function saveItem(
    input: Registry.Input & { revision?: number },
    previous?: Registry.Item,
    actor?: Auth.Actor,
  ): Promise<SavedItem> {
    const fail = (path: FieldError["path"], text: string) => ({ errors: [{ path, message: text }] })
    const { changelog, revision: requestedRevision, ...rawFields } = input
    const fields = rawFields as Registry.Input
    if (previous && previous.kind !== fields.kind)
      return fail(["kind"], `Cannot change '${previous.kind}' to '${fields.kind}'`)
    const others = [...items.values()].filter((item) => item.id !== previous?.id && item.kind === fields.kind)
    if (others.some((item) => item.name.toLowerCase() === fields.name.toLowerCase()))
      return fail(["name"], `A ${fields.kind} named '${fields.name}' already exists`)
    requireGuardrailAuthor(fields, actor)
    if (fields.kind === "guardrail") {
      const errors = guardrailReferenceErrors(fields.spec)
      if (errors.length) return { errors }
    }
    const now = new Date().toISOString()
    // The input passed its schema at the boundary, and the ID is made for its kind, so this is an item.
    const item = {
      ...fields,
      // Files change only through uploads, so a skill keeps the ones it has.
      ...(fields.kind === "skill"
        ? {
            spec: {
              ...fields.spec,
              files: previous?.kind === "skill" ? previous.spec.files : [],
              ...(previous?.kind === "skill" ? Registry.skillTerms(previous.spec) : {}),
            },
          }
        : {}),
      id: previous?.id ?? Id.create(fields.kind),
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      revision: previous?.revision ?? 1,
    } as Registry.Item
    const checkErrors = fieldErrorsFromFindings(itemStaticChecks(item))
    if (checkErrors.length) return { errors: checkErrors }
    const saved = await persistItem(item, previous, {
      changelog,
      author: actor?.id ?? "system",
      ...(requestedRevision === undefined ? {} : { expectedRevision: requestedRevision }),
    })
    if (!saved.ok) return { conflict: saved.conflict }
    if (previous === undefined && actor) {
      await saveItemMaintainers(saved.item.id, [actor.id])
      await deps.workspaces().place("registry", saved.item.id, deps.workspaces().targetWorkspace(actor))
    }
    return { item: itemView(saved.item) }
  }

  /**
   * Imports a skill, prompt or policy manifest as a draft by explicit target ID or case-insensitive name. Import
   * never publishes a version or changes existing history, even when `registry.autoPromote` is on.
   */
  async function importItem(value: unknown, actor?: Auth.Actor): Promise<SavedItem | undefined> {
    const parsed = ManifestImport.parseRegistry(value)
    if ("errors" in parsed) return { errors: parsed.errors }
    const { kind, manifest, itemID, expectedDraftRevision } = parsed.input
    const { existing, workspaceID, taken } = importTarget(
      "registry",
      itemID !== undefined
        ? items.get(itemID)
        : [...items.values()].find(
            (item) => item.kind === kind && item.name.toLowerCase() === manifest.name.toLowerCase(),
          ),
      itemID !== undefined,
      actor,
    )
    if (actor && !deps.workspaces().enforced()) Access.requireRegistryAdmin(actor)
    if (itemID !== undefined && !existing) return undefined
    if (actor) requireImportRole(existing, workspaceID, actor)
    if (taken) return { errors: [{ path: ["name"], message: `A ${kind} named '${manifest.name}' already exists` }] }
    if (existing && actor) requireItemMaintainer(existing.id, actor)
    if (existing && existing.kind !== kind)
      return { errors: [{ path: ["kind"], message: `Cannot change '${existing.kind}' to '${kind}'` }] }
    if (expectedDraftRevision !== undefined) {
      if (!existing)
        return {
          errors: [
            {
              path: ["expectedDraftRevision"],
              message: "expectedDraftRevision is only valid when updating an existing item",
            },
          ],
        }
      const current = itemRevisions.get(existing.id) ?? 0
      if (current !== expectedDraftRevision)
        return {
          conflict: {
            fields: [
              {
                path: ["expectedDraftRevision"],
                message: `Draft is at revision ${current}; expected ${expectedDraftRevision}`,
              },
            ],
            current: structuredClone(existing),
          },
        }
    }
    const others = [...items.values()].filter((item) => item.id !== existing?.id && item.kind === kind)
    if (others.some((item) => item.name.toLowerCase() === manifest.name.toLowerCase()))
      return { errors: [{ path: ["name"], message: `A ${kind} named '${manifest.name}' already exists` }] }
    let files: Registry.SkillFile[] = []
    if (parsed.input.kind === "skill") {
      const stored: { meta: Registry.SkillFile; bytes: Uint8Array<ArrayBuffer>; text: string }[] = []
      const errors: FieldError[] = []
      for (const [index, file] of parsed.input.manifest.files.entries()) {
        const buffer = Buffer.from(file.content, "base64")
        const bytes = new Uint8Array(buffer.byteLength)
        bytes.set(buffer)
        if (bytes.byteLength > Registry.MAX_FILE_BYTES) {
          errors.push({
            path: ["files", index],
            message: `The file '${file.name}' is larger than ${Registry.MAX_FILE_BYTES} bytes`,
          })
          continue
        }
        const text = await Extract.skillFile(bytes, file.name).catch((cause: unknown) => cause as Error)
        if (text instanceof Error) {
          errors.push({ path: ["files", index], message: text.message })
          continue
        }
        const meta: Registry.SkillFile = {
          id: Id.create("file"),
          name: file.name,
          contentType: Bun.file(file.name).type || "application/octet-stream",
          size: bytes.byteLength,
          chars: text.length,
          uploadedAt: new Date().toISOString(),
        }
        stored.push({ meta, bytes, text })
      }
      if (errors.length) return { errors }
      await Promise.all(stored.map(({ meta, bytes, text }) => SkillFiles.put(deps.files, meta, bytes, text)))
      files = stored.map(({ meta }) => meta)
    }
    const now = new Date().toISOString()
    const fields =
      parsed.input.kind === "skill"
        ? {
            kind: "skill" as const,
            name: parsed.input.manifest.name,
            description: parsed.input.manifest.description,
            category: parsed.input.manifest.metadata.category,
            spec: { body: parsed.input.manifest.body, files, ...Registry.skillTerms(parsed.input.manifest) },
          }
        : parsed.input.kind === "prompt"
          ? {
              kind: "prompt" as const,
              name: parsed.input.manifest.name,
              description: parsed.input.manifest.description,
              category: parsed.input.manifest.metadata.category,
              spec: { body: parsed.input.manifest.body },
            }
          : {
              kind: "policy" as const,
              name: parsed.input.manifest.name,
              description: parsed.input.manifest.description,
              category: parsed.input.manifest.category,
              spec: { rules: parsed.input.manifest.rules, noRemember: parsed.input.manifest.noRemember },
            }
    const item = {
      ...fields,
      id: existing?.id ?? Id.create(kind),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    } as Registry.Item
    const saved = await persistItem(item, existing, { publish: false, author: actor?.id ?? "system" })
    if (!saved.ok) {
      if (kind === "skill") await releaseUnreferencedFiles(files)
      return { conflict: saved.conflict }
    }
    if (existing === undefined && actor) {
      await saveItemMaintainers(saved.item.id, [actor.id])
      await deps.workspaces().place("registry", saved.item.id, deps.workspaces().targetWorkspace(actor))
    }
    if (kind === "skill" && existing?.kind === "skill")
      await releaseUnreferencedFiles(existing.spec.files.filter((file) => !files.some((entry) => entry.id === file.id)))
    return { item: itemView(saved.item) }
  }

  function requireImportRole(existing: Registry.Item | undefined, workspaceID: string, actor: Auth.Actor): void {
    if (!deps.workspaces().enforced()) return Access.requireRegistryAdmin(actor)
    if (existing) deps.workspaces().requireRole(workspaceID, actor, "builder")
    else deps.workspaces().creationWorkspace(actor)
  }

  /** One published skill for an Agent Plugin export, read as its manifest is for a caller who can read the item. */
  async function pluginExportSkill(
    id: string,
    requested: number | undefined,
    actor: Auth.Actor,
  ): ReturnType<PluginExport.Input["skill"]> {
    const item = items.get(id)
    if (item?.kind !== "skill" || deps.workspaces().hides("registry", id, actor)) return undefined
    const record = (await store.versions(id)).findLast(
      (entry) => requested === undefined || entry.version === requested,
    )
    if (!record) return { name: item.name }
    const built = await ManifestExport.skillManifest(manifestItems, item, record.spec, undefined)
    if ("errors" in built) return { name: item.name, error: built.errors[0]?.message ?? "Cannot be exported" }
    return { name: item.name, version: record.version, manifest: built.manifest }
  }

  /** The skill half of an Agent Plugin import: `importItem`, its permissions, and a dry run of them. */
  function pluginSkills(): PluginImport.Input["skills"] {
    return {
      target(id) {
        const item = items.get(id)
        return item?.kind === "skill"
          ? { name: item.name, category: item.category, revision: itemRevisions.get(id) ?? 0 }
          : undefined
      },
      check(name, targetID, actor) {
        const { existing, workspaceID, taken } = importTarget(
          "registry",
          targetID !== undefined
            ? items.get(targetID)
            : [...items.values()].find(
                (item) => item.kind === "skill" && item.name.toLowerCase() === name.toLowerCase(),
              ),
          targetID !== undefined,
          actor,
        )
        const named = { reason: "name_taken" as const, message: "A skill with this name already exists" }
        // An item of that name which no earlier import of this entry wrote is someone else's.
        if (taken || (targetID === undefined ? existing : !existing)) return named
        const others = [...items.values()].filter((item) => item.id !== targetID && item.kind === "skill")
        if (others.some((item) => item.name.toLowerCase() === name.toLowerCase())) return named
        try {
          requireImportRole(existing, workspaceID, actor)
          if (existing) requireItemMaintainer(existing.id, actor)
        } catch (cause) {
          if (cause instanceof Access.ForbiddenError) return { reason: "not_permitted", message: cause.message }
          throw cause
        }
      },
      async save(manifest, previous, actor) {
        const saved = await serialize(() =>
          importItem(
            {
              kind: "skill",
              manifest,
              ...(previous ? { itemID: previous.id, expectedDraftRevision: previous.revision } : {}),
            },
            actor,
          ),
        )
        if (!saved) return undefined
        if ("item" in saved) return { id: saved.item.id, revision: itemRevisions.get(saved.item.id) ?? 0 }
        return { message: ("errors" in saved ? saved.errors : saved.conflict.fields)[0]?.message ?? "Refused" }
      },
    }
  }

  /** HTTP guardrails post outside and can send install admins' secrets, so only install admins write them. */
  function requireGuardrailAuthor(input: Registry.Input, actor: Auth.Actor | undefined) {
    if (input.kind !== "guardrail" || input.spec.type !== "http") return
    if (actor && deps.workspaces().enforced()) Access.requireRegistryAdmin(actor)
  }

  function guardrailReferenceErrors(spec: Registry.Of<"guardrail">["spec"]): FieldError[] {
    if (spec.type !== "classifier") return []
    const record = deps.provider(spec.provider)
    if (!record) return [{ path: ["spec", "provider"], message: `Unknown model provider '${spec.provider}'` }]
    const keyError = deps.providerKeyError(spec.provider)
    if (keyError) return [{ path: ["spec", "provider"], message: keyError }]
    if (spec.model !== undefined && !record.info.models.includes(spec.model))
      return [
        {
          path: ["spec", "model"],
          message: `Model '${spec.model}' is not available in provider '${record.info.name}'`,
        },
      ]
    return []
  }

  /**
   * Cheap static checks for skill, prompt, policy and guardrail items before publish. Errors block publish; warnings
   * are returned by `checks` and do not block.
   */
  function itemStaticChecks(item: Registry.Item): StaticFinding[] {
    const findings: StaticFinding[] = []
    if (item.kind === "skill") {
      // Description is what the model uses to decide when to load the skill; missing is a warning so older
      // clients can still publish, but Studio and checks() surface it. An empty body blocks publish.
      if (!item.description.trim())
        findings.push({ level: "warning", path: ["description"], message: "A skill needs a description" })
      if (!item.spec.body.trim()) findings.push({ level: "error", path: ["body"], message: "A skill needs a body" })
    }
    if (item.kind === "prompt") {
      const max = promptMaxChars()
      if (item.spec.body.length > max)
        findings.push({
          level: "error",
          path: ["body"],
          message: `Prompt body is ${item.spec.body.length} characters; the limit is ${max}`,
        })
    }
    if (item.kind === "policy") {
      const parsed = Registry.PolicySpec.safeParse(item.spec)
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          findings.push({
            level: "error",
            path: issue.path.length ? (issue.path as FieldError["path"]) : ["rules"],
            message: issue.message,
          })
        }
      } else if (deps.ceilingID() !== null) {
        // Only when a registry policy is the ceiling: settings permission is the fallback floor and is not used
        // to refuse other policies (agents are still capped at compile time).
        const ceilingRules = ceiling().policy
        if (!policyWithinCeiling(parsed.data.rules, ceilingRules))
          findings.push({
            level: "error",
            path: ["rules"],
            message: "Policy rules exceed the policy ceiling",
          })
      }
    }
    findings.push(...labelDeprecatedFindings(item))
    return findings
  }

  /**
   * A label must not point at a deprecated version. Version records come from the registry store, which carries
   * optional `deprecated` / `deprecatedAt` flags.
   */
  function labelDeprecatedFindings(item: Registry.Item): StaticFinding[] {
    const labels = item.labels
    if (!labels || typeof labels !== "object") return []
    const findings: StaticFinding[] = []
    for (const [label, version] of Object.entries(labels)) {
      if (typeof version !== "number") continue
      const meta = deprecatedVersions.get(`${item.id}:${version}`)
      if (!meta) continue
      findings.push({
        level: "error",
        path: ["labels", label],
        message: `Label '${label}' points to deprecated version ${version}`,
      })
    }
    return findings
  }

  /**
   * Stores a changed item and recompiles, as a save does. Static checks still apply so file uploads cannot publish a
   * skill that fails them.
   */
  async function replaceItem(
    item: Registry.Item,
    actor?: Auth.Actor,
  ): Promise<{ ok: true } | { ok: false; conflict: Conflict<Registry.Item> } | { ok: false; errors: FieldError[] }> {
    const updated = { ...item, updatedAt: new Date().toISOString() }
    const checkErrors = fieldErrorsFromFindings(itemStaticChecks(updated))
    if (checkErrors.length) return { ok: false, errors: checkErrors }
    const saved = await persistItem(updated, items.get(updated.id), { author: actor?.id ?? "system" })
    return saved.ok ? { ok: true } : { ok: false, conflict: saved.conflict }
  }

  /**
   * Stores an item and publishes its immutable version through one path for body saves and file uploads/removals when
   * the content hash differs from the latest one. A publish conflict leaves the cached item at the store's latest
   * state.
   */
  async function persistItem(
    item: Registry.Item,
    previous: Registry.Item | undefined,
    meta: { changelog?: string; author?: string; publish?: boolean; expectedRevision?: number } = {},
  ): Promise<{ ok: true; item: Registry.Item } | { ok: false; conflict: Conflict<Registry.Item> }> {
    const expectedRevision = meta.expectedRevision ?? itemRevisions.get(item.id) ?? 0
    const nextItem = withItemRevision(item, previous ? expectedRevision + 1 : 1)
    let entry: Revision.Entry<Registry.Item>
    try {
      entry = previous ? await store.update(nextItem, expectedRevision) : await store.create(nextItem)
    } catch (cause) {
      return itemConflict(cause, item.id)
    }
    const stored = withItemRevision(entry.value, entry.revision)
    items.set(item.id, stored)
    if (!previous) await deps.workspaces().place("registry", stored.id, deps.workspaces().defaultID())
    itemRevisions.set(item.id, entry.revision)
    if (meta.publish === false) {
      const versions = await store.versions(stored.id)
      itemHistory.set(stored.id, new Map(versions.map((record) => [record.version, record])))
      const latest = versions.at(-1)
      if (latest) itemVersions.set(stored.id, latest.version)
      else itemVersions.delete(stored.id)
    } else {
      const published = await publishCurrent(stored, {
        author: meta.author ?? "system",
        changelog: meta.changelog ?? null,
      })
      if (!published.ok) return published
    }
    refresh()
    return { ok: true, item: items.get(item.id) ?? stored }
  }

  function rememberItemVersion(record: RegistryStore.VersionRecord) {
    const history = itemHistory.get(record.itemID) ?? new Map<number, RegistryStore.VersionRecord>()
    history.set(record.version, record)
    itemHistory.set(record.itemID, history)
    itemVersions.set(record.itemID, Math.max(0, ...history.keys()))
  }

  type PublishedCurrent =
    | { ok: true; record: RegistryStore.VersionRecord; published: boolean }
    | { ok: false; conflict: Conflict<Registry.Item> }

  /**
   * Publishes the current draft when its content hash differs from the latest version, moving `latest`. With
   * `registry.autoPromote` on, `production` also moves when a version was published (or `forcePromote` is set).
   */
  async function publishCurrent(
    item: Registry.Item,
    meta: { author: string; changelog?: string | null; forcePromote?: boolean },
  ): Promise<PublishedCurrent> {
    const latest = (await store.versions(item.id)).at(-1)
    let record: RegistryStore.VersionRecord
    let published = false
    if (latest && latest.hash === Hash.item(item)) {
      record = latest
    } else {
      try {
        record = await store.publish(item.id, {
          author: meta.author,
          changelog: meta.changelog ?? null,
          expectedRevision: itemRevisions.get(item.id) ?? 0,
        })
        published = true
      } catch (cause) {
        return itemConflict(cause, item.id)
      }
    }
    rememberItemVersion(record)
    const current = items.get(item.id) ?? item
    const previousProduction = current.labels?.[Registry.DEFAULT_LABEL]
    let promotedProduction = false
    if (deps.settings().registry.autoPromote !== false && (published || meta.forcePromote)) {
      try {
        const promoted = await store.promote(item.id, Registry.DEFAULT_LABEL, record.version, {
          actor: meta.author,
        })
        items.set(item.id, promoted)
        promotedProduction = previousProduction !== record.version
      } catch (cause) {
        return itemConflict(cause, item.id)
      }
    } else {
      items.set(item.id, {
        ...current,
        labels: { ...(current.labels ?? {}), latest: record.version },
      })
    }
    if (published)
      await emitWebhook({
        event: "registry.published",
        action: "published",
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: record.version,
        label: "latest",
        hash: record.hash,
        actor: meta.author,
      })
    if (promotedProduction) {
      const action =
        previousProduction !== undefined && record.version < previousProduction ? "rolled_back" : "promoted"
      await emitWebhook({
        event: `registry.${action}`,
        action,
        itemID: item.id,
        kind: item.kind,
        name: item.name,
        version: record.version,
        label: Registry.DEFAULT_LABEL,
        hash: record.hash,
        actor: meta.author,
        ...(previousProduction === undefined ? {} : { from: previousProduction }),
      })
    }
    return { ok: true, record, published }
  }

  async function itemConflict(cause: unknown, id: string): Promise<{ ok: false; conflict: Conflict<Registry.Item> }> {
    if (!(cause instanceof Revision.ConflictError)) throw cause
    const current = cause.current as Revision.Entry<Registry.Item> | undefined
    const currentItem = current ? withItemRevision(current.value, current.revision) : undefined
    if (current) {
      items.set(id, withItemRevision(current.value, current.revision))
      itemRevisions.set(id, current.revision)
    } else {
      items.delete(id)
      itemRevisions.delete(id)
    }
    if (!currentItem) {
      itemVersions.delete(id)
      itemHistory.delete(id)
    } else {
      const versions = await store.versions(id)
      itemHistory.set(id, new Map(versions.map((record) => [record.version, record])))
      const latest = versions.at(-1)
      if (latest) itemVersions.set(id, latest.version)
      else itemVersions.delete(id)
    }
    refresh()
    return {
      ok: false,
      conflict: {
        fields: conflictFields("The registry item changed in storage; reload and retry."),
        current: currentItem,
      },
    }
  }

  function fileOf(id: string, fileID: string, source: Registry.Item | undefined = items.get(id)) {
    return source?.kind === "skill" ? source.spec.files.find((file) => file.id === fileID) : undefined
  }

  /** Copies legacy skill-scoped blobs to content-addressed keys; version 1 is the first reference checked. */
  async function migrateSkillFiles() {
    for (const item of items.values()) {
      if (item.kind !== "skill") continue
      const versions = await store.versions(item.id)
      const files = [...versions.flatMap((version) => SkillFiles.fromSnapshot(version.spec)), ...item.spec.files]
      await SkillFiles.migrate(deps.files, item.id, files)
    }
  }

  /** Deletes content-addressed blobs only when no current item or published version references them. */
  async function releaseUnreferencedFiles(candidates: readonly Registry.SkillFile[]) {
    if (!candidates.length) return
    const referenced = new Set<string>()
    const remember = (files: readonly Registry.SkillFile[]) =>
      files.forEach((file) => referenced.add(SkillFiles.hash(file)))
    for (const item of items.values()) {
      if (item.kind !== "skill") continue
      remember(item.spec.files)
      for (const version of await store.versions(item.id)) remember(SkillFiles.fromSnapshot(version.spec))
    }
    const keys = new Set<string>()
    for (const file of candidates) {
      if (referenced.has(SkillFiles.hash(file))) continue
      for (const key of SkillFiles.keys(file)) keys.add(key)
    }
    if (keys.size) await deps.files.remove([...keys])
  }

  function usageRefOf(spec: AgentSpecContract.Info, id: string): Registry.UsageRef {
    const ref = [...AgentSpecContract.promptRefs(spec), ...spec.skills, ...spec.policies].find(
      (candidate) => AgentSpec.partID(candidate) === id,
    )
    if (ref === undefined || typeof ref === "string") return { label: Registry.DEFAULT_LABEL }
    return "label" in ref ? { label: ref.label } : { version: ref.version }
  }

  /** The published version a part ref currently resolves to, or null when its label/version is missing. */
  function resolvedVersionOf(
    item: Registry.Item,
    id: string,
    ref: AgentSpecContract.PartRef | Registry.UsageRef,
  ): number | null {
    const labels = "labels" in item && item.labels ? item.labels : {}
    if (typeof ref === "string") return labels[Registry.DEFAULT_LABEL] ?? null
    if ("label" in ref) return labels[ref.label] ?? null
    return itemHistory.get(id)?.has(ref.version) ? ref.version : null
  }

  /** Reads every item again. The returned function swaps them in, keeping the maps everything else refers to. */
  async function prepareReload() {
    const next = await Definitions.registry(store)
    return () => Definitions.adopt(maps, next)
  }

  return {
    registry,
    items,
    itemMaintainers,
    itemHistory,
    itemVersions,
    manifestItems,
    fileOf,
    resolvedVersionOf,
    pluginSkills,
    pluginExportSkill,
    migrateSkillFiles,
    prepareReload,
    changeRecords: () => [...registryChanges.values()],
  }
}

const ACTION_RANK: Record<Permission.Action, number> = { allow: 0, ask: 1, deny: 2 }

/**
 * A policy stays within the ceiling when none of its tool rules is looser than the ceiling's rule for the same tool
 * (stricter policies are fine).
 */
function policyWithinCeiling(policy: Permission.Ruleset, ceilingRules: Permission.Ruleset): boolean {
  const normalized = AgentSpec.normalizeRules(policy)
  const floor = AgentSpec.normalizeRules(ceilingRules)
  const keys = new Set([...Object.keys(normalized), ...Object.keys(floor)])
  for (const key of keys) {
    const policyRule = normalized[key] ?? normalized["*"] ?? "ask"
    const ceilingRule = floor[key] ?? floor["*"] ?? "ask"
    if (ruleLooserThan(policyRule, ceilingRule)) return false
  }
  return true
}

function ruleLooserThan(policyRule: Permission.Ruleset[string], ceilingRule: Permission.Ruleset[string]): boolean {
  const patterns = new Set<string>(["*"])
  if (typeof policyRule === "object") Object.keys(policyRule).forEach((pattern) => patterns.add(pattern))
  if (typeof ceilingRule === "object") Object.keys(ceilingRule).forEach((pattern) => patterns.add(pattern))
  for (const pattern of patterns) {
    const resource = pattern === "*" ? undefined : pattern
    const policyAction = PermissionPolicy.evaluate({ tool: policyRule }, "tool", resource)
    const ceilingAction = PermissionPolicy.evaluate({ tool: ceilingRule }, "tool", resource)
    if (ACTION_RANK[policyAction] < ACTION_RANK[ceilingAction]) return true
  }
  return false
}
