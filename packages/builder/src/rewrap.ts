export * as Rewrap from "./rewrap"

import type { Keyring } from "@xone/contracts/keyring"

import type { ChannelStore } from "./channel-store"
import { ConnectionStore } from "./connection-store"
import type { IdentityStore } from "./identity-store"
import type { ProviderStore } from "./provider-store"
import type { PushStore } from "./push-store"
import { Revision } from "./revision"
import { SecretBox } from "./secret-box"
import type { SecretStore } from "./secret-store"
import type { WorkspaceStore } from "./workspace-store"

/** Every store that keeps sealed values. A new sealed field must be listed in `records`. */
export interface Stores {
  secrets: SecretStore.Store
  providers: ProviderStore.Store
  connections: ConnectionStore.Store
  identity: IdentityStore.Store
  channels: ChannelStore.Store
  push: PushStore.Store
  /** Workspace secrets, when the install stores them. */
  workspaces?: WorkspaceStore.Store
}

interface Unit {
  purpose: Keyring.Purpose
  sealed: SecretBox.Sealed[]
  /** Re-seals and stores by compare-and-swap; false when another writer changed the record first. */
  save(): Promise<boolean>
}

/** Counts of sealed values by kind, key and format. */
export async function status(stores: Stores, box: SecretBox.Box): Promise<Keyring.Status> {
  return report(await records(stores, box), box)
}

/**
 * Moves sealed values to the active key and current format. Every record is one compare-and-swap, and only records
 * that still need it are touched, so a call may be interrupted, repeated or run next to normal writes.
 */
export async function run(
  stores: Stores,
  box: SecretBox.Box,
  options: { limit: number },
): Promise<Keyring.RewrapResult> {
  const pending = (await records(stores, box)).filter((unit) => unit.sealed.some((sealed) => !box.current(sealed)))
  const counts = { rewrapped: 0, skipped: 0, failed: 0 }
  for (const unit of pending) {
    if (counts.rewrapped >= options.limit) break
    const outcome = await unit.save().then(
      (saved) => (saved ? "rewrapped" : "skipped"),
      (cause: unknown) => {
        if (cause instanceof Revision.ConflictError) return "skipped"
        if (cause instanceof SecretBox.OpenError) return "failed"
        throw cause
      },
    )
    counts[outcome] += 1
  }
  return { ...(await status(stores, box)), ...counts }
}

async function records(stores: Stores, box: SecretBox.Box): Promise<Unit[]> {
  const again = async (ownerID: string, name: string, sealed: SecretBox.Sealed, purpose: Keyring.Purpose) =>
    box.current(sealed) ? sealed : box.seal(ownerID, name, await box.open(ownerID, name, sealed, purpose), purpose)
  const secrets = (await stores.secrets.entries()).map(({ value, revision }): Unit => ({
    purpose: "user-secret",
    sealed: [value.sealed],
    async save() {
      const sealed = await again(value.ownerID, value.name, value.sealed, "user-secret")
      await stores.secrets.update({ ...value, sealed }, revision)
      return true
    },
  }))
  const providers = (await stores.providers.entries()).map(({ value, revision }): Unit => ({
    purpose: "provider-key",
    sealed: [value.sealed],
    async save() {
      const sealed = await again(value.info.id, "API_KEY", value.sealed, "provider-key")
      await stores.providers.update({ ...value, sealed }, revision)
      return true
    },
  }))
  const connections = (await stores.connections.entries()).map(({ value, revision }): Unit => ({
    purpose: "connection",
    sealed: Object.values(value.sealed).filter((sealed) => sealed !== null),
    async save() {
      const field = async (name: ConnectionStore.SealedField) => {
        const sealed = value.sealed[name]
        if (sealed === null || box.current(sealed)) return sealed
        return ConnectionStore.seal(box, value, name, await ConnectionStore.open(box, value, name, sealed))
      }
      const sealed = {
        clientSecret: await field("clientSecret"),
        accessToken: await field("accessToken"),
        refreshToken: await field("refreshToken"),
      }
      await stores.connections.update({ ...value, sealed }, revision)
      return true
    },
  }))
  const mfa = (await stores.identity.listUsers()).flatMap((account) =>
    (["secret", "pendingSecret"] as const).flatMap((field): Unit[] => {
      const stored = account.mfa?.[field]
      if (!stored) return []
      const sealed = SecretBox.parse(stored)
      return [
        {
          purpose: "mfa",
          sealed: [sealed ?? { keyID: "unreadable", alg: "AES-256-GCM", nonce: "", ciphertext: "" }],
          async save() {
            if (!sealed) throw new SecretBox.OpenError("A stored MFA secret is not readable")
            const next = await again(account.id, "MFA_TOTP", sealed, "mfa")
            return stores.identity.replaceMfaSecret(account.id, field, stored, JSON.stringify(next))
          },
        },
      ]
    }),
  )
  const channels = (await stores.channels.listBindings()).map((record): Unit => ({
    purpose: "channel",
    sealed: [record.inbound, record.outbound],
    async save() {
      const next = {
        inbound: await again(record.binding.id, "inbound", record.inbound, "channel"),
        outbound: await again(record.binding.id, "outbound", record.outbound, "channel"),
      }
      return stores.channels.replaceSecrets(record.binding.id, record, next)
    },
  }))
  const push = (await stores.push.sealedConfigs()).flatMap((record): Unit[] => {
    const stored = record.sealed
    if (!stored) return []
    return [
      {
        purpose: "push",
        sealed: [stored],
        async save() {
          const sealed = await again(record.taskID, record.id, stored, "push")
          return stores.push.replaceSealed(record.taskID, record.id, stored, sealed)
        },
      },
    ]
  })
  const workspaceSecrets = stores.workspaces
    ? (await stores.workspaces.allSecrets()).map((record): Unit => ({
        purpose: "workspace-secret",
        sealed: [record.sealed],
        async save() {
          const sealed = await again(record.workspaceID, record.name, record.sealed, "workspace-secret")
          await stores.workspaces!.putSecret({ ...record, sealed, revision: record.revision + 1 })
          return true
        },
      }))
    : []
  return [...secrets, ...providers, ...connections, ...mfa, ...channels, ...push, ...workspaceSecrets]
}

function report(units: readonly Unit[], box: SecretBox.Box): Keyring.Status {
  const values = units.flatMap((unit) => unit.sealed.map((sealed) => ({ purpose: unit.purpose, sealed })))
  const usage = new Map<string, Keyring.Usage>()
  for (const { purpose, sealed } of values) {
    const format = SecretBox.formatOf(sealed)
    const key = JSON.stringify([purpose, sealed.keyID, format])
    const found = usage.get(key)
    if (found) found.values += 1
    else usage.set(key, { purpose, keyID: sealed.keyID, format, values: 1, available: box.has(sealed.keyID) })
  }
  return {
    activeKeyID: box.keyID,
    usage: [...usage.values()].toSorted(
      (a, b) => a.purpose.localeCompare(b.purpose) || a.keyID.localeCompare(b.keyID) || a.format - b.format,
    ),
    remaining: values.filter(({ sealed }) => !box.current(sealed)).length,
  }
}
