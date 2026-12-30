export * as UserSecrets from "./user-secrets"

import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { Registry } from "@xone/contracts/registry"
import { Secret } from "@xone/contracts/secret"
import type { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import type { Builder, Conflict } from "./builder"
import type { ConnectionStore } from "./connection-store"
import { conflictFields, message, webhookSecretName } from "./domains/shared"
import { Hash } from "./hash"
import { Latest } from "./latest"
import { Revision } from "./revision"
import type { SecretBox } from "./secret-box"
import type { SecretStore } from "./secret-store"
import type { Secrets } from "./secrets"
import type { ToolboxStore } from "./toolbox-store"

/** Everything per-user secrets need from the Builder. Functions are read at call time, so later domains can be wired. */
export interface Input {
  store: SecretStore.Store
  /** Unset without a secret keyring: nothing can then be stored or read. */
  secretBox: Awaited<ReturnType<typeof SecretBox.create>> | undefined
  settings: () => Settings.Info
  items: () => Iterable<Registry.Item>
  sharedConnections: () => Promise<ConnectionStore.Record[]>
  toolboxHeads: () => Iterable<ToolboxStore.HeadRecord>
  versionsOf: (toolboxID: string) => ToolboxStore.VersionRecord[]
  /** Whether the owner's secret of this name resolves. */
  usable: (ownerID: string, name: string) => boolean
  forgetAttempts: (ownerID: string) => void
  purgeConnections: (ownerID: string, actor?: Auth.Actor) => Promise<void>
  /** Reads again what else is sealed with the keyring and recompiles. */
  reloaded: () => Promise<void>
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
}

export async function create(deps: Input) {
  const { secretBox } = deps
  const secretStore = deps.store
  const secretPlaintexts = new Map<string, string>()
  const secretErrors = new Map<string, string>()
  const secretMetadata = new Map<string, { ownerID: string; name: string; updatedAt: string }>()
  const secretRevisions = new Map<string, number>()
  const secretCreated = new Map<string, string>()
  const secretKey = (ownerID: string, name: string) => `${ownerID}:${name}`
  const secretCiphertexts = new Map<string, string>()
  const sealedID = (sealed: SecretBox.Sealed) => `${sealed.keyID}:${sealed.nonce}:${sealed.ciphertext}`
  const openSecret = async (record: SecretStore.Record): Promise<{ value: string } | { error: string }> => {
    if (!secretBox) return { error: `Secret '${record.name}' cannot be decrypted: no secret keyring is configured` }
    return secretBox.open(record.ownerID, record.name, record.sealed, "user-secret").then(
      (value) => ({ value }),
      (cause: unknown) => ({ error: message(cause) }),
    )
  }
  /** Moves on every secret write this process applies to the maps above. */
  let secretWrites = 0
  const setSecret = (entry: Revision.Entry<SecretStore.Record>, opened: { value: string } | { error: string }) => {
    const record = entry.value
    const key = secretKey(record.ownerID, record.name)
    secretRevisions.set(key, entry.revision)
    secretCreated.set(key, record.createdAt)
    secretMetadata.set(key, { ownerID: record.ownerID, name: record.name, updatedAt: record.updatedAt })
    secretCiphertexts.set(key, sealedID(record.sealed))
    secretPlaintexts.delete(key)
    secretErrors.delete(key)
    if ("value" in opened) secretPlaintexts.set(key, opened.value)
    else secretErrors.set(key, opened.error)
  }
  const forgetSecret = (key: string) => {
    secretRevisions.delete(key)
    secretCreated.delete(key)
    secretPlaintexts.delete(key)
    secretErrors.delete(key)
    secretMetadata.delete(key)
    secretCiphertexts.delete(key)
  }
  /** Loads what other processes changed; unchanged secrets are not decrypted again. */
  const refreshSecrets = Latest.loader({
    writes: () => secretWrites,
    load: async () => {
      const entries = await secretStore.entries()
      const changed = entries.filter((entry) => {
        const key = secretKey(entry.value.ownerID, entry.value.name)
        return (
          secretRevisions.get(key) !== entry.revision || secretCiphertexts.get(key) !== sealedID(entry.value.sealed)
        )
      })
      return {
        entries,
        opened: await Promise.all(changed.map(async (entry) => ({ entry, value: await openSecret(entry.value) }))),
      }
    },
    apply: ({ entries, opened }) => {
      const stored = new Set(entries.map((entry) => secretKey(entry.value.ownerID, entry.value.name)))
      for (const key of [...secretRevisions.keys()]) if (!stored.has(key)) forgetSecret(key)
      opened.forEach((item) => setSecret(item.entry, item.value))
    },
  })
  /** Before a value is sent: one replaced or deleted anywhere is never used from memory. */
  async function syncSecret(ownerID: string | null, name: string) {
    if (ownerID === null) return
    const key = secretKey(ownerID, name)
    const record = await secretStore.get(ownerID, name)
    if (!record) return void (await refreshSecrets())
    if (secretCiphertexts.get(key) !== sealedID(record.sealed)) await refreshSecrets()
    const now = Date.now()
    if (record.lastUsedAt !== undefined && now - Date.parse(record.lastUsedAt) < 3_600_000) return
    await secretStore.touch(ownerID, name, new Date(now).toISOString())
  }
  await refreshSecrets()

  const api: Builder.Info["secrets"] = {
    list: async (ownerID) => {
      await refreshSecrets()
      const stored = await secretStore.list(ownerID)
      return stored
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map(({ name, updatedAt, lastUsedAt }) => ({
          name,
          updatedAt,
          revision: secretRevisions.get(secretKey(ownerID, name)) ?? 1,
          ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
        }))
    },
    put: (ownerID, name, value, revision, actor) =>
      deps.serialize(() => putSecret(ownerID, name, value, revision, actor)),
    remove: (ownerID, name, actor) => deps.serialize(() => removeSecret(ownerID, name, actor)),
    reload: () => deps.serialize(() => deps.reloaded()),
    platformRefs: () => [
      ...[
        { name: deps.settings().knowledge.reranker?.apiKeyRef, usedBy: "the knowledge reranker" },
        { name: deps.settings().knowledge.ocr?.apiKeyRef, usedBy: "the knowledge OCR service" },
      ].flatMap(({ name, usedBy }) => (name ? [{ name, usedBy }] : [])),
      ...(deps.settings().webhooks?.targets ?? []).flatMap((target) => {
        const name = webhookSecretName(target)
        return name ? [{ name, usedBy: `webhook '${target.id ?? target.url}'` }] : []
      }),
      ...[...deps.items()].flatMap((item) =>
        item.kind === "guardrail" && item.spec.type === "http" && item.spec.credential
          ? [{ name: item.spec.credential.secret, usedBy: `guardrail '${item.name}'` }]
          : [],
      ),
    ],
    ownerUses: async (ownerID) => {
      const connections = (await deps.sharedConnections()).flatMap((record) =>
        record.secret && record.secretOwnerID === ownerID
          ? [`shared connection '${record.id}' (${record.secret})`]
          : [],
      )
      const toolboxes = [...deps.toolboxHeads()]
        .filter((head) => !head.deletedAt && head.ownerID === ownerID)
        .flatMap((head) => {
          const spec = deps.versionsOf(head.id).find((entry) => entry.version === head.publishedVersion)?.spec
          return (spec?.sources ?? [])
            .flatMap((source) => (source.type === "api" || source.type === "openapi" ? source.credentials : []))
            .filter((credential) => deps.usable(ownerID, credential.secret))
            .map((credential) => `toolbox '${head.name}' (${credential.secret})`)
        })
      return [...connections, ...new Set(toolboxes)]
    },
    purgeOwner: (ownerID, actor) => deps.serialize(() => purgeOwner(ownerID, actor)),
  }

  /** What `Secrets.scoped` reads a user's stored values from. */
  const values: Parameters<typeof Secrets.scoped>[1] = {
    get(ownerID, name) {
      if (ownerID === null) return undefined
      const key = secretKey(ownerID, name)
      const value = secretPlaintexts.get(key)
      if (value !== undefined) return { value }
      const error = secretErrors.get(key)
      return error === undefined ? undefined : { error }
    },
    valuesFor(ownerID) {
      const prefix = `${ownerID}:`
      return [...secretPlaintexts.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value)
    },
  }

  /** Reads and opens every secret; the returned function swaps them all in at once. */
  async function prepareReload() {
    const secretEntries = await secretStore.entries()
    const openedSecrets = await Promise.all(secretEntries.map((entry) => openSecret(entry.value)))
    return () => {
      for (const map of [secretPlaintexts, secretErrors, secretMetadata, secretRevisions, secretCreated]) map.clear()
      secretCiphertexts.clear()
      secretEntries.forEach((entry, index) => setSecret(entry, openedSecrets[index]!))
      secretWrites++
    }
  }

  return { api, values, sync: syncSecret, refresh: refreshSecrets, prepareReload }

  async function putSecret(
    ownerID: string,
    rawName: string,
    rawValue: string,
    requestedRevision?: number,
    actor?: Auth.Actor,
  ): Promise<{ secret: Secret.Metadata } | { errors: Toolbox.FieldError[] } | { conflict: Conflict<Secret.Metadata> }> {
    const parsedName = Secret.Name.safeParse(rawName)
    if (!parsedName.success)
      return { errors: [{ path: ["name"], message: parsedName.error.issues[0]?.message ?? "Invalid secret name" }] }
    const parsedValue = Secret.PutInput.safeParse({ value: rawValue })
    if (!parsedValue.success)
      return { errors: [{ path: ["value"], message: parsedValue.error.issues[0]?.message ?? "Invalid secret value" }] }
    if (!secretBox)
      return {
        errors: [{ path: ["value"], message: "Secret storage is not configured: the server needs a secret keyring" }],
      }
    const now = new Date().toISOString()
    const key = secretKey(ownerID, parsedName.data)
    // Without a revision the write is based on what this server had shown, not on what it reads now.
    const known = secretRevisions.get(key)
    await refreshSecrets()
    const existingRevision = secretRevisions.get(key)
    const expectedRevision =
      existingRevision === undefined ? undefined : (requestedRevision ?? known ?? existingRevision)
    const sealed = await secretBox.seal(ownerID, parsedName.data, parsedValue.data.value, "user-secret")
    const record: SecretStore.Record = {
      ownerID,
      name: parsedName.data,
      sealed,
      createdAt: secretCreated.get(key) ?? now,
      updatedAt: now,
    }
    try {
      const entry =
        expectedRevision === undefined
          ? await secretStore.create(record)
          : await secretStore.update(record, expectedRevision)
      setSecret(entry, { value: parsedValue.data.value })
      secretWrites++
      await deps.recordConfig(
        "config.secret.set",
        actor?.id ?? null,
        secretKey(ownerID, parsedName.data),
        entry.revision,
        Hash.sha256({ ownerID, name: parsedName.data }),
      )
      return {
        secret: { name: parsedName.data, updatedAt: entry.value.updatedAt, revision: entry.revision },
      }
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<SecretStore.Record> | undefined
      if (current) setSecret(current, await openSecret(current.value))
      else forgetSecret(key)
      secretWrites++
      return {
        conflict: {
          fields: conflictFields("The secret changed in storage; reload and retry."),
          current: current
            ? { name: current.value.name, updatedAt: current.value.updatedAt, revision: current.revision }
            : undefined,
        },
      }
    }
  }

  async function removeSecret(ownerID: string, name: string, actor?: Auth.Actor): Promise<boolean> {
    const key = secretKey(ownerID, name)
    const revision = secretRevisions.get(key) ?? null
    const removed = await secretStore.remove(ownerID, name)
    forgetSecret(key)
    secretWrites++
    if (removed)
      await deps.recordConfig("config.secret.removed", actor?.id ?? null, key, revision, Hash.sha256({ ownerID, name }))
    return removed
  }

  async function purgeOwner(ownerID: string, actor?: Auth.Actor) {
    deps.forgetAttempts(ownerID)
    for (const record of await secretStore.list(ownerID)) await removeSecret(ownerID, record.name, actor)
    await deps.purgeConnections(ownerID, actor)
  }
}

/** The environment names that stored settings, toolboxes and connections refer to: all `env` may be asked for. */
export function envNames(input: {
  allowEnv: readonly string[]
  toolboxVersions: ReadonlyMap<string, readonly ToolboxStore.VersionRecord[]>
  toolboxHeads: ReadonlyMap<string, ToolboxStore.HeadRecord>
  connectionRecords: ReadonlyMap<string, ConnectionStore.Record>
  envFallback: (ownerID: string | null, envFallback: boolean) => boolean
}) {
  return [
    ...input.allowEnv,
    ...[...input.toolboxVersions.values()]
      .flat()
      .filter((version) => input.envFallback(version.ownerID, version.envFallback))
      .flatMap((version) => version.spec.sources)
      .flatMap((source) =>
        source.type === "api" || source.type === "openapi"
          ? source.credentials.map((credential) => credential.secret)
          : [],
      ),
    ...[...input.connectionRecords.values()].flatMap((record) => {
      if (!record.secret || !record.envFallback) return []
      const head = input.toolboxHeads.get(record.toolboxID)
      return head && input.envFallback(head.ownerID, head.envFallback) ? [record.secret] : []
    }),
  ]
}
