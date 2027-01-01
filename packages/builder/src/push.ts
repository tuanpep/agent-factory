export * as Push from "./push"

import { Id } from "@xone/contracts/id"
import { Egress } from "@xone/tools/egress"
import { HttpRequest } from "@xone/tools/http-request"
import { z } from "zod"

import type { PushStore } from "./push-store"
import { RateLimit } from "./rate-limit"
import type { SecretBox } from "./secret-box"

/**
 * A2A push notifications: the settings of each task, and the queue that delivers them. Delivery is at least once: a
 * server that dies after the receiver took a notification and before that was stored sends it again once its claim
 * ends, so receivers must tolerate a duplicate.
 */

export const MAX_CONFIGS_PER_TASK = 10
export const MAX_ATTEMPTS = 8
/** Sends to one host within `RATE.windowMs`, counted across servers when the rate-limit store is shared. */
export const RATE: RateLimit.WindowPolicy = { maxRequests: 60, windowMs: 60_000 }
export const TIMEOUT_MS = 10_000
/** How long a claim holds: well past the send's own timeout, DNS included. */
export const CLAIM_MS = 60_000
/** How many deliveries one tick sends at once. */
const BATCH = 20

/** How long to wait after the given number of failed sends: 5 seconds, then four times longer, up to an hour. */
export function retryDelayMs(attempts: number) {
  return Math.min(5000 * 4 ** (attempts - 1), 3_600_000)
}

/** Printable ASCII, so a value can never add a header or fail while one is written. */
const headerValue = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[\x20-\x7e]*$/, "Use printable ASCII characters only")

/** A setting as a caller asks for it. Empty strings read as absent, as the A2A wire format sends them. */
export const Input = z.object({
  id: z
    .string()
    .max(128)
    .regex(/^[\x21-\x7e]*$/)
    .optional(),
  url: z.string().min(1).max(2048),
  token: headerValue(1024).optional(),
  authentication: z
    .object({
      scheme: z
        .string()
        .max(64)
        .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, "Not an HTTP authentication scheme"),
      credentials: headerValue(4096).optional(),
    })
    .optional(),
})
export type Input = z.input<typeof Input>

/** A setting as read back: never the token or the credentials. */
export interface View {
  taskID: string
  id: string
  url: string
  authentication?: { scheme: string }
  createdAt: string
}

/** A change a caller is told about. `messageID` of a waiting task names the question, so each is told once. */
export type Update = { taskID: string; contextID: string; timestamp: string } & (
  | { state: "waiting" | "auth_required"; message: { messageID: string; text: string } }
  | { state: "completed" | "failed" | "canceled"; message?: { messageID: string; text: string } }
)

const STATES = {
  waiting: "TASK_STATE_INPUT_REQUIRED",
  auth_required: "TASK_STATE_AUTH_REQUIRED",
  completed: "TASK_STATE_COMPLETED",
  failed: "TASK_STATE_FAILED",
  canceled: "TASK_STATE_CANCELED",
} as const

/** The A2A 1.0 `StreamResponse` in its JSON form, limited to the status update a notification carries. */
export interface StreamResponse {
  statusUpdate: {
    taskId: string
    contextId: string
    status: {
      state: (typeof STATES)[Update["state"]]
      timestamp: string
      message?: {
        messageId: string
        contextId: string
        taskId: string
        role: "ROLE_AGENT"
        parts: { text: string; mediaType: "text/plain" }[]
      }
    }
  }
}

export function payload(update: Update): StreamResponse {
  const { taskID: taskId, contextID: contextId, state, timestamp, message } = update
  return {
    statusUpdate: {
      taskId,
      contextId,
      status: {
        state: STATES[state],
        timestamp,
        ...(message
          ? {
              message: {
                messageId: message.messageID,
                contextId,
                taskId,
                role: "ROLE_AGENT",
                parts: [{ text: message.text, mediaType: "text/plain" }],
              },
            }
          : {}),
      },
    },
  }
}

/** A setting that cannot be stored; the message is safe to show the caller. */
export class RefusedError extends Error {
  override name = "PushRefusedError"
}

const full = () => new RefusedError(`A task takes at most ${MAX_CONFIGS_PER_TASK} notification settings`)

/** A checked setting, not stored yet. `secrets` is still plain and never leaves the server's memory unsealed. */
export interface Prepared {
  id: string
  url: string
  scheme: string | null
  secrets: string | null
}

/** What is sealed per setting. */
const Secrets = z.object({ token: z.string().optional(), credentials: z.string().optional() })

export interface Options {
  store: PushStore.Store
  rateLimit: RateLimit.Store
  /** Without one, a setting with a token or credentials is refused. */
  box?: SecretBox.Box
  /**
   * Egress rules for every address. Callers choose these addresses, so the server passes no internal-host approvals.
   */
  policy?: () => Egress.Policy
  /** Asked before every send; a delivery it refuses is given up. Unset: every stored setting is sent to. */
  allowed?: (config: PushStore.ConfigRecord) => Promise<boolean>
  /** The shared outbound transport; replaced only to reach a local receiver in tests. */
  transport?: (input: HttpRequest.RequestInput) => Promise<unknown>
  now?: () => number
  timeoutMs?: number
}

export type Service = ReturnType<typeof create>

export function create(options: Options) {
  const { store, box } = options
  const now = options.now ?? Date.now
  const transport = options.transport ?? HttpRequest.send
  const policy = () => options.policy?.() ?? {}
  const at = (time: number) => new Date(time).toISOString()
  const running = new Set<Promise<void>>()
  const state = { closed: false }

  const view = (record: PushStore.ConfigRecord): View => ({
    taskID: record.taskID,
    id: record.id,
    url: record.url,
    ...(record.scheme === null ? {} : { authentication: { scheme: record.scheme } }),
    createdAt: record.createdAt,
  })

  /** HTTPS, no credentials in the address, and only public addresses behind the name. */
  const checkAddress = async (address: string) => {
    const url = URL.canParse(address) ? new URL(address) : undefined
    if (!url || url.protocol !== "https:" || url.username || url.password)
      throw new RefusedError("The notification address must be an https URL without a user name or password")
    await Egress.inspect(url, policy()).catch(() => {
      throw new RefusedError("The notification address must resolve to a public address")
    })
  }

  const headers = async (config: PushStore.ConfigRecord) => {
    if (config.sealed && !box) throw new Error("Secret storage is not configured")
    const secrets = config.sealed
      ? Secrets.parse(JSON.parse(await box!.open(config.taskID, config.id, config.sealed, "push")))
      : {}
    return {
      "content-type": "application/a2a+json",
      ...(config.scheme !== null && secrets.credentials
        ? { authorization: `${config.scheme} ${secrets.credentials}` }
        : {}),
      ...(secrets.token ? { "x-a2a-notification-token": secrets.token } : {}),
    }
  }

  /** Posts one notification. The address is inspected and pinned again, and no redirect is followed. */
  const send = async (config: PushStore.ConfigRecord, body: string) => {
    const url = new URL(config.url)
    if (url.protocol !== "https:") throw new Error("Not an https address")
    await transport({
      url,
      method: "POST",
      headers: await headers(config),
      body,
      policy: policy(),
      timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      maxBytes: 8 * 1024,
      overflow: "truncate",
      maxRedirects: 0,
    })
  }

  const deliver = async (due: PushStore.DeliveryRecord) => {
    // The claim: whoever moves the revision first sends it, and nobody else sees it due until the claim ends.
    const claimed = await store.saveDelivery({ ...due, attempts: due.attempts + 1, nextAt: at(now() + CLAIM_MS) })
    if (!claimed) return
    const config = await store.config(claimed.taskID, claimed.configID)
    if (!config) return
    // Claimed this often without a result: the sends keep taking their server down, so stop.
    if (due.attempts >= MAX_ATTEMPTS)
      return void (await store.saveDelivery({ ...claimed, attempts: due.attempts, state: "failed" }))
    if (options.allowed && !(await options.allowed(config)))
      return void (await store.saveDelivery({
        ...claimed,
        attempts: due.attempts,
        state: "failed",
        error: "no access",
      }))
    const host = RateLimit.key("push", "host", new URL(config.url).hostname)
    const limit = await options.rateLimit.hit(host, RATE, now())
    if (limit.blocked)
      return void (await store.saveDelivery({
        ...claimed,
        attempts: due.attempts,
        nextAt: at(now() + limit.retryAfterSeconds * 1000),
      }))
    const failure = await send(config, claimed.payload).then(
      () => undefined,
      // Only the kind and status are kept: a message could quote what was sent.
      (cause: unknown) =>
        cause instanceof HttpRequest.Failure ? [cause.kind, cause.status].filter(Boolean).join(" ") : "not sent",
    )
    await store.saveDelivery(
      failure === undefined
        ? { ...claimed, state: "delivered", error: undefined }
        : {
            ...claimed,
            state: claimed.attempts >= MAX_ATTEMPTS ? "failed" : "pending",
            nextAt: at(now() + retryDelayMs(claimed.attempts)),
            error: failure,
          },
    )
  }

  const sweep = async () => {
    const due = await store.due(at(now()), BATCH)
    const failures = (await Promise.allSettled(due.map(deliver))).filter((result) => result.status === "rejected")
    await store.prune()
    if (failures.length) throw new AggregateError(failures.map((result) => result.reason))
  }

  /**
   * Checks everything about a setting that can be refused, storing nothing, so a caller can refuse before it starts the
   * work to be told about. With a task, also that it can take one more. Throws `RefusedError`.
   */
  const prepare = async (input: Input, taskID?: string): Promise<Prepared> => {
    const parsed = Input.safeParse(input)
    if (!parsed.success) throw new RefusedError(parsed.error.issues.map((issue) => issue.message).join("; "))
    const { url, authentication } = parsed.data
    const token = parsed.data.token || undefined
    const credentials = authentication?.credentials || undefined
    await checkAddress(url)
    const id = parsed.data.id || Id.create("pushConfig")
    const secret = token !== undefined || credentials !== undefined
    if (secret && !box) throw new RefusedError("This server cannot store a token or credentials")
    if (taskID !== undefined) {
      const existing = await store.configs(taskID)
      if (existing.length >= MAX_CONFIGS_PER_TASK && !existing.some((config) => config.id === id)) throw full()
    }
    return {
      id,
      url,
      scheme: authentication?.scheme ?? null,
      secrets: secret ? JSON.stringify({ token, credentials }) : null,
    }
  }

  /** Stores a prepared setting for a task the caller owns; the same ID replaces it. Throws `RefusedError`. */
  const save = async (taskID: string, prepared: Prepared, owner?: PushStore.Owner): Promise<View> => {
    const { id, url, scheme, secrets } = prepared
    const record: PushStore.ConfigRecord = {
      taskID,
      id,
      url,
      scheme,
      sealed: secrets === null ? null : await box!.seal(taskID, id, secrets, "push"),
      ...(owner ? { owner } : {}),
      createdAt: at(now()),
    }
    if (!(await store.putConfig(record, MAX_CONFIGS_PER_TASK))) throw full()
    return view(record)
  }

  return {
    prepare,
    save,
    /** `prepare` and `save` in one. The caller of this function checks that the task is the owner's. */
    async create(taskID: string, input: Input, owner?: PushStore.Owner): Promise<View> {
      return save(taskID, await prepare(input), owner)
    },
    /** Every setting of the task and who made it, for a caller that tells each of them what it may see. */
    async owners(taskID: string) {
      return (await store.configs(taskID)).map((config) => ({ id: config.id, owner: config.owner }))
    },
    async get(taskID: string, id: string) {
      const found = await store.config(taskID, id)
      return found && view(found)
    },
    async list(taskID: string) {
      return (await store.configs(taskID)).map(view)
    },
    /** Also drops what was still owed to it. Deleting one that is gone is not an error. */
    delete: (taskID: string, id: string) => store.removeConfig(taskID, id),
    /** Drops every setting of a task that no longer exists. */
    forget: (taskID: string) => store.removeTask(taskID),
    /** Tasks whose end has not been queued for some setting, for a caller that checks them. */
    watched: () => store.watched(),
    /**
     * Queues the change for every setting of the task, or only the named one. Safe to repeat and to call from several servers: each question,
     * and the end of the task, is queued once per setting, and a newer change replaces one not yet delivered.
     */
    async notify(update: Update, configID?: string) {
      const open = update.state === "waiting" || update.state === "auth_required"
      const identity = open ? `waiting:${update.message.messageID}` : "ended"
      const body = JSON.stringify(payload(update))
      const configs = await store.configs(update.taskID)
      for (const config of configs.filter((entry) => configID === undefined || entry.id === configID))
        await store.enqueue({
          id: Id.create("pushDelivery"),
          taskID: config.taskID,
          configID: config.id,
          identity,
          final: !open,
          payload: body,
          state: "pending",
          attempts: 0,
          nextAt: at(now()),
          revision: 0,
        })
    },
    /** Sends what is due, then removes the settings of ended tasks that have nothing left to send. */
    async tick() {
      if (state.closed) return
      const current = sweep()
      running.add(current)
      await current.finally(() => running.delete(current))
    },
    /** Starts no more sends and waits for those in progress. */
    async close() {
      state.closed = true
      await Promise.allSettled(running)
    },
  }
}
