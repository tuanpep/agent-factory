export * as Channels from "./channels"

import { Engine } from "@xone/agent/engine"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Channel } from "@xone/contracts/channel"
import { Id } from "@xone/contracts/id"
import type { Run } from "@xone/contracts/run"
import type { Wait } from "@xone/contracts/wait"

import { Access } from "./access"
import type { AuditStore } from "./audit-store"
import type { Builder } from "./builder"
import { ChannelPort } from "./channel"
import type { ChannelStore } from "./channel-store"
import { Hash } from "./hash"
import { RateLimit } from "./rate-limit"
import { Scoring } from "./scoring"
import type { SecretBox } from "./secret-box"
import { TriggerSignature } from "./trigger-signature"

/** How long an offered action stays usable, never past the wait it answers. */
export const ACTION_TTL_MS = 15 * 60_000
const EVENTS_PER_MINUTE = 120
/** Longer than a lookup and a send together, so a live sender is never taken for a dead one. */
const LEASE_MS = 30_000
const MAX_ATTEMPTS = 20
const MAX_BACKOFF_MS = 5 * 60_000
const MAX_ANSWER = 4000
/** Arguments longer than this cannot be shown whole, so the request is answered in Chat. */
const MAX_ARGUMENTS = 1500
/** Leads an answer the agent's completion rules did not accept, so it never reads as plain success. */
export const UNVERIFIED = "This answer was not confirmed to meet the agent's completion rules. Open Chat for details."

export interface FieldError {
  path: (string | number)[]
  message: string
}

export interface Inbound {
  timestamp?: string
  signature?: string
  rawBody: string
}

export type Received =
  Channel.Ack | { error: "not_found" | "bad_request" | "rate_limited"; message: string; retryAfterSeconds?: number }

export interface Options {
  /** The caller opens it and closes it. */
  store: ChannelStore.Store
  builder: Pick<Builder.Info, "engine" | "admitRun" | "agents">
  port: ChannelPort.Port
  /** Signing secrets are kept sealed; without a keyring no binding can be made or used. */
  box?: SecretBox.Box
  audit: AuditStore.Store
  rateLimit: RateLimit.Store
  /** The user as they are now, or undefined when they may no longer act. */
  actor: (userID: string) => Promise<Auth.Actor | undefined>
  /** Where Chat is served. Replies link there, so without it no binding can be made. */
  chatURL?: string
  now?: () => number
  /** When set, channel administration uses this instead of install admin. */
  mayManage?: (agentID: string, actor: Auth.Actor) => boolean
  placed?: (bindingID: string, agentID: string) => Promise<void>
  /** Whether an admin approved the processing location at this URL. Without it no platform connection carries anything. */
  approved?: (url: string) => boolean
  /** Whether a mapped user may still act for this agent. */
  mayAct?: (agentID: string, actor: Auth.Actor) => boolean
}

export type Service = ReturnType<typeof create>

/**
 * Messaging channels. An inbound event is verified, then stored once under its binding, workspace and event ID, then
 * started as an ordinary run of its mapped user in the thread's Chat session. What is owed back to the channel is
 * derived from stored runs and waits into an outbox, so nothing depends on this process staying up.
 */
export function create(options: Options) {
  const { store, port, box } = options
  const engine = options.builder.engine
  const requireManage = (agentID: string, actor: Auth.Actor) => {
    if (options.mayManage) {
      if (!options.mayManage(agentID, actor)) throw new Access.ForbiddenError("Admin role required")
      return
    }
    Access.requireAdmin(actor)
  }
  const managed = async (bindingID: string, actor: Auth.Actor) => {
    if (!options.mayManage) Access.requireAdmin(actor)
    const current = await store.binding(bindingID)
    if (current) requireManage(current.binding.agentID, actor)
    else Access.requireAdmin(actor)
    return current
  }
  const located = (binding: Pick<Channel.Binding, "platform">) => {
    const url = Channel.PLATFORM_URLS[binding.platform ?? "custom"]
    return url === undefined || options.approved?.(url) === true
  }
  const mappedFor = async (agentID: string, bindingID: string, senderID: string, userID?: string) => {
    const actor = await mapped(bindingID, senderID, userID)
    return actor && (options.mayAct?.(agentID, actor) ?? true) ? actor : undefined
  }
  const now = options.now ?? Date.now
  const time = (at = now()) => new Date(at).toISOString()
  // One dispatch or collection at a time in this process; across processes the run store's request identity decides.
  let working: Promise<unknown> = Promise.resolve()
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = working.then(work)
    working = next.catch(() => undefined)
    return next
  }

  const audit = (
    type:
      | "config.channel.created"
      | "config.channel.disabled"
      | "config.channel.enabled"
      | "config.channel.sender_added"
      | "config.channel.sender_removed",
    actor: Auth.Actor,
    target: string,
    state: unknown,
  ) => options.audit.appendConfig({ type, actor: actor.id, target, version: null, hash: Hash.sha256(state) })

  /** The mapped sender, while the mapping still names the same user and that user may act. */
  async function mapped(bindingID: string, senderID: string, userID?: string) {
    const sender = await store.sender(bindingID, senderID)
    if (!sender || (userID !== undefined && sender.userID !== userID)) return undefined
    return options.actor(sender.userID)
  }

  const callerOf = (event: ChannelStore.EventRecord) =>
    `channel:${event.bindingID}:${event.workspaceID}:${event.threadID}`

  const link = (sessionID: string | undefined) =>
    `${(options.chatURL ?? "").replace(/\/+$/, "")}/${sessionID ? `?chat=${encodeURIComponent(sessionID)}` : ""}`

  async function enqueue(
    event: ChannelStore.EventRecord,
    runID: string,
    identity: string,
    message: Pick<Channel.Message, "text" | "link" | "actions">,
    waitID?: string,
  ) {
    await store.enqueue({
      id: Id.create("channelDelivery"),
      bindingID: event.bindingID,
      runID,
      identity,
      senderID: event.senderID!,
      userID: event.userID!,
      ...(waitID ? { waitID } : {}),
      message: {
        key: `${event.bindingID}:${runID || "-"}:${identity}`,
        workspaceID: event.workspaceID,
        threadID: event.threadID!,
        ...message,
      },
      state: "pending",
      attempts: 0,
      nextAt: time(),
      revision: 1,
    })
  }

  const finishEvent = ({ text: _, ...event }: ChannelStore.EventRecord) => store.saveEvent({ ...event, state: "done" })

  const dispatched = ({ text: _, ...event }: ChannelStore.EventRecord, runID: string) =>
    store.saveEvent({ ...event, state: "dispatched", runID })

  /**
   * Starts the run of one message, through ordinary admission. Returns false when it has to wait, which holds back
   * later messages of its thread.
   */
  async function dispatch(event: ChannelStore.EventRecord): Promise<boolean> {
    const record = await store.binding(event.bindingID)
    const actor =
      record && record.binding.disabledAt === null && located(record.binding)
        ? await mapped(event.bindingID, event.senderID!, event.userID)
        : undefined
    if (!record || !actor) {
      await finishEvent(event)
      return true
    }
    // A run stored just before this process stopped is this event's run.
    const stored = await engine.store.request(callerOf(event), event.eventID)
    if (stored) {
      await dispatched(event, stored.runID)
      return true
    }
    const { agentID } = record.binding
    const caller = { transport: "chat" as const, actor }
    const refuse = async (text: string) => {
      await enqueue(event, "", `refused:${event.eventID}`, { text, link: link(undefined) })
      await finishEvent(event)
      return true
    }
    try {
      const found = await store.thread(event.bindingID, event.workspaceID, event.threadID!)
      const thread = found ?? (await openThread(event, caller, agentID))
      // Someone else's thread: it stays theirs.
      if (thread.userID !== actor.id) {
        await finishEvent(event)
        return true
      }
      const session = await engine.getSession(thread.sessionID)
      if (!session) return await refuse("This conversation is no longer in Chat. Start a new thread to continue.")
      const previous = session.lastRunID ? await engine.store.get(session.lastRunID) : undefined
      // A message never joins a running turn: that queue is not stored.
      if (previous?.status === "running") return false
      const { start } = await options.builder.admitRun(caller, {
        sessionID: session.id,
        task: event.text!,
        ...(session.lastRunID ? {} : { agentID }),
      })
      const run = await engine.start({
        ...start,
        request: { caller: callerOf(event), id: event.eventID, digest: event.digest },
        // A run started since the check above: this message waits for its own turn.
        whenBusy: "refuse",
      })
      await dispatched(event, run.id)
      return true
    } catch (cause) {
      // Another process got there first, or the session is busy or too many runs are going on: look again later.
      if (
        cause instanceof Store.DuplicateRequestError ||
        cause instanceof Engine.ConflictError ||
        cause instanceof Engine.RunLimitError
      )
        return false
      if (
        cause instanceof Access.ForbiddenError ||
        cause instanceof Access.NotPublishedError ||
        cause instanceof Access.SessionNotFoundError ||
        cause instanceof Access.SelectorConflictError ||
        cause instanceof Engine.InputError ||
        cause instanceof Engine.UnknownError
      )
        return refuse("This message could not be started. Open Chat to continue.")
      throw cause
    }
  }

  async function openThread(
    event: ChannelStore.EventRecord,
    caller: { transport: "chat"; actor: Auth.Actor },
    agentID: string,
  ) {
    // The rights are checked before anything is created for them.
    await options.builder.admitRun(caller, { agentID, task: event.text! })
    const session = await engine.createSession({ agentID }, caller.actor.id)
    const thread = await store.claimThread({
      bindingID: event.bindingID,
      workspaceID: event.workspaceID,
      threadID: event.threadID!,
      userID: caller.actor.id,
      sessionID: session.id,
    })
    if (thread.sessionID !== session.id) await engine.deleteSession(session.id)
    return thread
  }

  /** Dispatches waiting messages, oldest first and in order within a thread. */
  async function dispatchAll() {
    const held = new Set<string>()
    for (const event of await store.openEvents()) {
      if (event.state !== "received" || event.text === undefined) continue
      const thread = callerOf(event)
      if (held.has(thread)) continue
      const done = await dispatch(event).catch((cause: unknown) => {
        console.error(`Channel event of ${event.bindingID} could not be dispatched; trying again.`, cause)
        return false
      })
      if (!done) held.add(thread)
    }
  }

  async function descendants(runID: string): Promise<string[]> {
    const children = await engine.store.children(runID)
    return [runID, ...(await Promise.all(children.map((child) => descendants(child.id)))).flat()]
  }

  /** What a pending request is told as, with actions only for the user's own tool approval that can be shown whole. */
  async function notify(
    binding: Channel.Binding,
    event: ChannelStore.EventRecord,
    run: Run.Info,
    wait: Wait.Info,
  ): Promise<void> {
    const args = wait.request.arguments
    const offer =
      binding.approvals === "actions" &&
      wait.kind === "approval" &&
      wait.role === undefined &&
      wait.actor === event.userID &&
      typeof args === "string" &&
      args.length <= MAX_ARGUMENTS
    const expiresAt = time(Math.min(Date.parse(wait.expiresAt), now() + ACTION_TTL_MS))
    const actions = offer
      ? await Promise.all(
          Channel.Intent.options.map(async (intent) => {
            const action = await store.claimAction({
              id: Id.create("channelAction"),
              bindingID: binding.id,
              workspaceID: event.workspaceID,
              threadID: event.threadID!,
              senderID: event.senderID!,
              userID: event.userID!,
              waitID: wait.id,
              attempt: wait.attempt,
              intent,
              expiresAt,
              usedAt: null,
            })
            return { id: action.id, intent: action.intent, expiresAt: action.expiresAt }
          }),
        )
      : undefined
    const what =
      wait.kind === "approval"
        ? `An approval is needed to use '${wait.tool}'.`
        : wait.kind === "question"
          ? "The agent has a question."
          : "The run is waiting for a request to be answered."
    await enqueue(
      event,
      run.id,
      `wait:${wait.id}:${wait.attempt}`,
      actions
        ? { text: `${what}\n${args as string}`, link: link(run.sessionID ?? undefined), actions }
        : { text: `${what} Open Chat to answer it.`, link: link(run.sessionID ?? undefined) },
      wait.id,
    )
  }

  /** Turns what a dispatched run now holds into owed messages. */
  async function collect(event: ChannelStore.EventRecord) {
    const record = await store.binding(event.bindingID)
    if (!record || record.binding.disabledAt !== null) return
    // Read before the waits: a run seen as ended has none left to miss.
    const run = await engine.store.get(event.runID!)
    if (!run) return finishEvent(event)
    if (run.status === "running") {
      for (const runID of await descendants(run.id))
        for (const wait of await engine.store.waits({ status: "pending", runID }))
          if (Date.parse(wait.expiresAt) > now()) await notify(record.binding, event, run, wait)
      return
    }
    const answer = run.answer ?? ""
    const shown = answer.length > MAX_ANSWER ? `${answer.slice(0, MAX_ANSWER)}… (continued in Chat)` : answer
    await enqueue(event, run.id, "answer", {
      text:
        run.status !== "completed" || !answer
          ? "The run ended without an answer. Open Chat for details."
          : Scoring.flagged(run)
            ? `${UNVERIFIED}\n\n${shown}`
            : shown,
      link: link(run.sessionID ?? undefined),
    })
    await finishEvent(event)
  }

  async function collectAll() {
    for (const event of await store.openEvents()) {
      if (event.state !== "dispatched") continue
      await collect(event).catch((cause: unknown) =>
        console.error(`Channel replies of ${event.bindingID} could not be prepared; trying again.`, cause),
      )
    }
  }

  /** Sends one owed message, looking it up first whenever an earlier try may have reached the channel. */
  async function deliver(delivery: ChannelStore.DeliveryRecord) {
    const record = await store.binding(delivery.bindingID)
    // A disabled binding sends nothing; what it owes stays for when it is enabled again.
    if (!box || !record || record.binding.disabledAt !== null || !located(record.binding)) return
    const drop = () => store.saveDelivery({ ...delivery, state: "failed" })
    if (!(await mappedFor(record.binding.agentID, delivery.bindingID, delivery.senderID, delivery.userID)))
      return drop()
    const closed = async () =>
      delivery.waitID !== undefined && (await engine.store.getWait(delivery.waitID))?.status !== "pending"
    const uncertain = delivery.state !== "pending"
    if (!uncertain && (await closed())) return drop()
    const claimed = await store.saveDelivery({
      ...delivery,
      state: "sending",
      attempts: delivery.attempts + 1,
      nextAt: time(now() + LEASE_MS),
    })
    if (!claimed) return
    const target = {
      url: new URL(record.binding.outboundURL),
      secret: await box.open(record.binding.id, "outbound", record.outbound, "channel"),
    }
    const delivered = (reference: string) => store.saveDelivery({ ...claimed, state: "delivered", reference })
    const retry = (state: "pending" | "unconfirmed") =>
      store.saveDelivery({
        ...claimed,
        state: claimed.attempts >= MAX_ATTEMPTS ? "failed" : state,
        nextAt: time(now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** claimed.attempts)),
      })
    if (uncertain) {
      const found = await port.lookup(target, delivery.message.key).catch(() => "unknown" as const)
      if (found === "unknown") return retry("unconfirmed")
      if (found) return delivered(found.reference)
      if (await closed()) return store.saveDelivery({ ...claimed, state: "failed" })
    }
    const sent = await port.send(target, delivery.message).catch((cause: unknown) => ({ cause }))
    if ("cause" in sent) return retry(sent.cause instanceof ChannelPort.NotSent ? "pending" : "unconfirmed")
    return delivered(sent.reference)
  }

  async function deliverAll() {
    for (const delivery of await store.due(time()))
      await deliver(delivery).catch((cause: unknown) =>
        console.error(`Channel delivery ${delivery.id} failed; trying again.`, cause),
      )
  }

  /** Answers the wait an action was offered for, when everything it is bound to still holds. */
  async function act(event: ChannelStore.EventRecord, input: Extract<Channel.Event, { type: "action" }>) {
    const action = await store.action(input.actionID)
    const bound =
      action !== undefined &&
      action.bindingID === event.bindingID &&
      action.workspaceID === input.workspaceID &&
      action.threadID === input.threadID &&
      action.senderID === input.senderID &&
      action.usedAt === null &&
      Date.parse(action.expiresAt) > now()
    const record = bound && options.mayAct ? await store.binding(action.bindingID) : undefined
    const actor = !bound
      ? undefined
      : options.mayAct
        ? record && (await mappedFor(record.binding.agentID, action.bindingID, action.senderID, action.userID))
        : await mapped(action.bindingID, action.senderID, action.userID)
    if (!bound || !actor) return false
    // Never with admin rights: a channel speaks only for the user's own requests.
    const answered = await engine.answer(
      action.waitID,
      { action: action.intent, attempt: action.attempt },
      { id: actor.id, admin: false },
    )
    if (answered.kind !== "accepted") return false
    await store.useAction(action.id, time())
    return true
  }

  return {
    async list(): Promise<Channel.Binding[]> {
      return (await store.listBindings()).map((record) => record.binding)
    },

    async create(
      input: Channel.BindingInput,
      actor: Auth.Actor,
    ): Promise<{ binding: Channel.Binding } | { errors: FieldError[] }> {
      const { inboundSecret, outboundSecret, ...fields } = Channel.BindingInput.parse(input)
      requireManage(fields.agentID, actor)
      const refused = (path: string, message: string) => ({ errors: [{ path: [path], message }] })
      if (!options.builder.agents.get(fields.agentID)) return refused("agentID", `Unknown agent '${fields.agentID}'`)
      if (!box) return refused("inboundSecret", "Secret storage is not configured: the server needs a secret keyring")
      if (!options.chatURL) return refused("name", "Set XONE_PUBLIC_URL first: channel replies link to Chat")
      if (!located(fields))
        return refused(
          "platform",
          `Approve '${new URL(Channel.PLATFORM_URLS[fields.platform]!).host}' as a processing location first`,
        )
      const binding: Channel.Binding = {
        ...fields,
        id: Id.create("channel"),
        createdBy: actor.id,
        createdAt: time(),
        disabledAt: null,
      }
      await store.createBinding({
        binding,
        inbound: await box.seal(binding.id, "inbound", inboundSecret, "channel"),
        outbound: await box.seal(binding.id, "outbound", outboundSecret, "channel"),
      })
      await options.placed?.(binding.id, binding.agentID)
      await audit("config.channel.created", actor, binding.id, binding)
      return { binding }
    },

    async setDisabled(bindingID: string, disabled: boolean, actor: Auth.Actor) {
      await managed(bindingID, actor)
      const record = await store.setDisabled(bindingID, disabled ? time() : null)
      if (record)
        await audit(disabled ? "config.channel.disabled" : "config.channel.enabled", actor, bindingID, record.binding)
      return record?.binding
    },

    async senders(bindingID: string, actor: Auth.Actor): Promise<Channel.Sender[] | undefined> {
      const current = await managed(bindingID, actor)
      if (!current) return undefined
      return (await store.listSenders(bindingID)).map(({ bindingID: _, ...sender }) => sender)
    },

    async addSender(
      bindingID: string,
      input: Channel.SenderInput,
      actor: Auth.Actor,
    ): Promise<{ sender: Channel.Sender } | { errors: FieldError[] } | undefined> {
      const current = await managed(bindingID, actor)
      if (!current) return undefined
      const user = await options.actor(input.userID)
      if (!user) return { errors: [{ path: ["userID"], message: "Name an enabled user" }] }
      if (options.mayAct && !options.mayAct(current.binding.agentID, user))
        return { errors: [{ path: ["userID"], message: "Name a member of this agent's workspace" }] }
      const sender = { ...input, createdBy: actor.id, createdAt: time() }
      if (!(await store.addSender({ ...sender, bindingID })))
        return { errors: [{ path: ["senderID"], message: "This sender is already mapped; remove it first" }] }
      await audit("config.channel.sender_added", actor, bindingID, sender)
      return { sender }
    },

    async removeSender(bindingID: string, senderID: string, actor: Auth.Actor) {
      await managed(bindingID, actor)
      const removed = await store.removeSender(bindingID, senderID)
      if (removed) await audit("config.channel.sender_removed", actor, bindingID, { senderID })
      return removed
    },

    /**
     * One inbound request. The signature and its age are checked before anything is read from the body or stored, and
     * an unknown or disabled binding answers as a forged request does.
     */
    async receive(bindingID: string, inbound: Inbound): Promise<Received> {
      const missing = { error: "not_found" as const, message: "No channel with that ID" }
      const record = await store.binding(bindingID)
      if (!box || !record || record.binding.disabledAt !== null) return missing
      const secret = await box.open(bindingID, "inbound", record.inbound, "channel")
      const { timestamp, signature, rawBody } = inbound
      if (!timestamp || !signature || !TriggerSignature.verify(secret, timestamp, rawBody, signature, now()))
        return missing
      const limit = await options.rateLimit.hit(RateLimit.key("channel", "binding", bindingID), {
        maxRequests: EVENTS_PER_MINUTE,
        windowMs: 60_000,
      })
      if (limit.blocked)
        return {
          error: "rate_limited",
          message: "This channel is rate limited; try again later.",
          retryAfterSeconds: limit.retryAfterSeconds,
        }
      const parsed = Channel.Event.safeParse(safeJSON(rawBody))
      if (!parsed.success)
        return { error: "bad_request", message: parsed.error.issues.map((issue) => issue.message).join("; ") }
      const input = parsed.data
      if (input.workspaceID !== record.binding.workspaceID || !located(record.binding)) return { status: "ignored" }
      const actor = await mapped(bindingID, input.senderID)
      const thread = actor && (await store.thread(bindingID, input.workspaceID, input.threadID))
      // An action is bound to its own sender and thread, which `act` checks.
      const heard = actor !== undefined && (input.type === "action" || !thread || thread.userID === actor.id)
      const key = { bindingID, workspaceID: input.workspaceID, eventID: input.eventID }
      const claimed = await store.claimEvent({
        ...key,
        digest: Hash.sha256(input),
        receivedAt: time(),
        // Nothing of an unheard sender is kept but the event ID, so a later mapping cannot revive it.
        ...(heard
          ? {
              state: "received" as const,
              threadID: input.threadID,
              senderID: input.senderID,
              userID: actor.id,
              ...(input.type === "message" ? { text: input.text } : {}),
            }
          : { state: "done" as const }),
      })
      if (claimed.event.digest !== Hash.sha256(input)) return { status: "ignored" }
      if (!claimed.created && claimed.event.state !== "received")
        return { status: claimed.event.senderID ? "duplicate" : "ignored" }
      if (!heard) return { status: "ignored" }
      const status = claimed.created ? ("accepted" as const) : ("duplicate" as const)
      if (input.type === "message") {
        // The event is stored, so a failure from here on is retried by `tick`, not by the channel.
        await serialize(dispatchAll).catch((cause: unknown) => console.error("Channel dispatch failed.", cause))
        return { status }
      }
      const accepted = await act(claimed.event, input)
      await finishEvent(claimed.event)
      return { status: accepted ? status : "ignored" }
    },

    /** Dispatches waiting messages, then prepares and sends what is owed. Apps call it every second or so. */
    async tick() {
      await serialize(async () => {
        await dispatchAll()
        await collectAll()
      })
      await deliverAll()
    },

    /** Waits for the work under way. */
    async close() {
      await working
    },
  }
}

function safeJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
