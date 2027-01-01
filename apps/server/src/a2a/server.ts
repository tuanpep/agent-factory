export * as A2a from "./server"

import {
  AgentCard,
  formatSSEEvent,
  A2A_VERSION_HEADER,
  Role,
  TaskState,
  type CancelTaskRequest,
  type DeleteTaskPushNotificationConfigRequest,
  type GetTaskPushNotificationConfigRequest,
  type GetTaskRequest,
  type ListTaskPushNotificationConfigsRequest,
  type ListTasksRequest,
  type ListTasksResponse,
  type Message,
  type SendMessageRequest,
  type StreamResponse,
  type SubscribeToTaskRequest,
  type Task,
  type TaskPushNotificationConfig,
} from "@a2a-js/sdk"
import {
  ContentTypeNotSupportedError,
  ExtendedAgentCardNotConfiguredError,
  RequestMalformedError,
  TaskNotCancelableError,
  TaskNotFoundError,
  UnsupportedOperationError,
} from "@a2a-js/sdk/errors"
import { type A2ARequestHandler, JsonRpcTransportHandler, ServerCallContext, validateVersion } from "@a2a-js/sdk/server"
import { Guardrail } from "@xone/agent/guardrail"
import { Screen } from "@xone/agent/screen"
import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Push } from "@xone/builder/push"
import { A2aTask } from "@xone/contracts/a2a-task"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"
import type { Run } from "@xone/contracts/run"
import { Sse } from "@xone/contracts/sse"
import type { Wait } from "@xone/contracts/wait"
import { Hono } from "hono"
import type { Context } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { type Caller, labelled, runnable } from "../mcp/server"
import { PublicOrigin } from "../public-origin"
import { TraceContext } from "../trace-context"
import type { A2aPush } from "./push"

/** The longest answer the engine takes, which the untrusted-input label counts towards. */
const MAX_ANSWER_CHARS = 4000

/** How long a cancel waits for the run to end, which another server process may have to do. */
const CANCEL_WAIT_MS = 10_000

const PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

/** What is hidden in text about a waiting request, over the redaction it was stored with. */
const OUTBOUND = [
  Guardrail.compile(
    {
      type: "secrets",
      action: "redact",
      formats: ["sk", "aws", "jwt", "private_key"],
      stages: ["memory.write"],
      onError: "block",
    },
    { id: "a2a-secrets" },
  ),
  Guardrail.compile(
    {
      type: "pii",
      action: "redact",
      types: ["card", "iban", "national_id"],
      stages: ["memory.write"],
      onError: "block",
    },
    { id: "a2a-pii" },
  ),
]

/** The exact text that decides a request: the word, one space and its ID. Anything else decides nothing. */
const DECISION = new RegExp(`^(approve|reject) ((?:${Id.prefixes.permission}|${Id.prefixes.connection})_[0-9a-f-]+)$`)

const HOW_TO_REPLY = "Send exactly `approve <requestID>` or `reject <requestID>`, or the same as a data part"

/**
 * The A2A 1.0 JSON-RPC endpoint of one published agent. A task is a run, read from the engine's own store, so tasks
 * survive restarts and there is no second copy to keep in step. A context is the Yellow Duck session of its runs; an
 * agent API key gets no session, so its context is the run itself and takes no follow-up. A caller reads only tasks it
 * started over A2A: an agent key its own, a person their own.
 *
 * A run that asks a question or an approval is `INPUT_REQUIRED`, and one that needs an account connected is
 * `AUTH_REQUIRED`, until the stored wait is decided. A message with the task ID answers a question. An approval takes
 * only a decision that names the request, and only from the signed-in user of the run; an agent key may only decline.
 * An account is connected in the browser, never by a message. An agent key's run waits for a person only when the
 * platform lets unattended runs wait and its run-as account can sign in to Chat; otherwise the engine refuses at once.
 */
export function a2aHandlers(
  app: Builder.Info,
  artifacts: Artifacts.Service,
  allowedHosts: readonly string[],
  options: {
    cancelWaitMs?: number
    publicOrigin?: string
    push: Push.Service
    /** Checks a task for notifications at once; the server's own periodic check is what they depend on. */
    notifications: A2aPush.Service
    /** Where Chat is. Without it a waiting request names no page. */
    chatURL?: string
    /** Whether a person can sign in as this account. Unset: nobody can, so an agent key's run waits for nobody. */
    signsIn?: (userID: string) => Promise<boolean>
  },
) {
  return new Hono()
    .get(Api.routes.a2a.card.path, (c) => {
      const target = resolve(c)
      if (target instanceof Response) return target
      const origin = PublicOrigin.of(c.req.raw, allowedHosts, options.publicOrigin)
      return Http.json(AgentCard.toJSON(card(target.spec, origin)))
    })
    .post(Api.routes.a2a.rpc.path, async (c) => {
      const target = resolve(c)
      if (target instanceof Response) return target
      const text = await c.req.text()
      const context = new ServerCallContext({ requestedVersion: c.req.header(A2A_VERSION_HEADER) })
      const origin = PublicOrigin.of(c.req.raw, allowedHosts, options.publicOrigin)
      const agentCard = card(target.spec, origin)
      try {
        validateVersion(context.requestedVersion, agentCard, "JSONRPC")
      } catch (error) {
        return Http.json({
          jsonrpc: "2.0",
          id: requestID(text),
          error: JsonRpcTransportHandler.mapToJSONRPCError(error),
        })
      }
      const transport = new JsonRpcTransportHandler(
        handler(target.caller, target.spec, origin, agentCard, {
          cancelWaitMs: options.cancelWaitMs ?? CANCEL_WAIT_MS,
          traceLink: TraceContext.parse(c.req.header("traceparent")),
        }),
      )
      const answer = await transport.handle(text, context)
      if (!(Symbol.asyncIterator in answer)) return Http.json(answer)
      // The first event is read before answering, so a refused request is a plain JSON-RPC error, not a stream.
      const first = await answer.next().catch((error: unknown) => ({
        refused: { jsonrpc: "2.0", id: requestID(text), error: JsonRpcTransportHandler.mapToJSONRPCError(error) },
      }))
      if ("refused" in first) return Http.json(first.refused)
      return stream(first, answer)
    })

  /** The caller and the agent it may run here, or the refusal. An agent it may not run reads as missing. */
  function resolve(c: Context): { caller: Caller; spec: AgentSpec.Info } | Response {
    if (!app.settings.current().a2aServer.enabled)
      return Http.error("forbidden", "The A2A endpoint is disabled in the platform settings")
    if (c.req.header("origin") && !Middleware.originAllowed(c.req.raw, allowedHosts))
      return Http.error("forbidden", "Origin is required and must be allowed")
    const actor = Middleware.actorOf(c)
    const agentKey = Middleware.agentKeyOf(c)
    const caller: Caller = { actor, agentKey, approvals: "none", owner: agentKey?.id ?? actor.id }
    const spec = runnable(app, caller, "a2a").find((candidate) => candidate.id === c.req.param("agentID"))
    if (!spec) return Http.error("not_found", "No agent with that ID")
    return { caller, spec }
  }

  function card(spec: AgentSpec.Info, origin: string): AgentCard {
    const url = `${origin}${Api.path(Api.routes.a2a.rpc.path, { agentID: spec.id })}`
    return {
      name: spec.name,
      description: spec.description,
      version: String(app.agents.get(spec.id)?.revision ?? 1),
      supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: "1.0", tenant: "" }],
      provider: undefined,
      capabilities: { streaming: true, pushNotifications: true, extendedAgentCard: false, extensions: [] },
      securitySchemes: {
        bearer: {
          scheme: {
            $case: "httpAuthSecurityScheme",
            value: { scheme: "Bearer", bearerFormat: "", description: "A personal access token or agent API key" },
          },
        },
      },
      securityRequirements: [{ schemes: { bearer: { list: [] } } }],
      defaultInputModes: ["text/plain"],
      defaultOutputModes: ["text/plain"],
      skills: [
        {
          id: spec.id,
          name: spec.name,
          description: spec.description,
          tags: ["agent"],
          examples: [],
          inputModes: [],
          outputModes: [],
          securityRequirements: [],
        },
      ],
      signatures: [],
    }
  }

  /** The A2A operations for one caller and agent. */
  function handler(
    caller: Caller,
    spec: AgentSpec.Info,
    origin: string,
    agentCard: AgentCard,
    { cancelWaitMs, traceLink }: { cancelWaitMs: number; traceLink?: Run.TraceLink },
  ): A2ARequestHandler {
    const owned = async (id: string) => {
      const run = await app.engine.store.get(id)
      if (!run || !owns(run, spec.id, caller) || !(await app.projects.readable([run], caller.actor)).length)
        throw new TaskNotFoundError(`Task '${id}' was not found`)
      return run
    }

    const { waitsOf, openWaits, mayApprove, redacted, statusOf } = reading(app, caller, options.chatURL)

    /**
     * The task once it stops: its run has ended, or (unless `untilEnded`) it asks something only a person moves on.
     * Watches the run wherever it is held, and stops watching when `signal` aborts.
     */
    const stopped = async (runID: string, options: { signal?: AbortSignal; untilEnded?: boolean } = {}) => {
      const result = Promise.withResolvers<Task>()
      const unsubscribes: (() => void)[] = []
      const watched = new Set<string>()
      const state = { done: false }
      const check = (ended: boolean) =>
        void owned(runID)
          .then(task)
          .then((now) => {
            const { state } = now.status!
            const interrupted =
              state === TaskState.TASK_STATE_INPUT_REQUIRED || state === TaskState.TASK_STATE_AUTH_REQUIRED
            if (ended || interrupted) result.resolve(now)
          })
          .catch(result.reject)
      const watch = (id: string) => {
        if (watched.has(id)) return
        watched.add(id)
        void app.engine
          .subscribe(id, 0, (event) => {
            if (event.type === "subagent.started") watch(event.childRunID)
            else if (event.type === "run.finished" && id === runID) check(true)
            else if (ASKS.has(event.type) && !options.untilEnded) check(false)
          })
          .then((unsubscribe) => {
            if (state.done) unsubscribe()
            else unsubscribes.push(unsubscribe)
          })
          .catch(result.reject)
      }
      const abandon = () => result.reject(new Error("Stopped watching the task"))
      options.signal?.addEventListener("abort", abandon, { once: true })
      watch(runID)
      return result.promise.finally(() => {
        state.done = true
        options.signal?.removeEventListener("abort", abandon)
        unsubscribes.forEach((unsubscribe) => unsubscribe())
      })
    }

    const task = async (run: Run.Info, withArtifacts = true): Promise<Task> => ({
      id: run.id,
      contextId: run.sessionID ?? run.id,
      status: await statusOf(run),
      artifacts: withArtifacts && run.status !== "running" ? await outputs(run) : [],
      history: [],
      metadata: undefined,
    })

    /** The answer, then one artifact per file of the run, downloaded with the caller's own token. */
    const outputs = async (run: Run.Info): Promise<Task["artifacts"]> => {
      const files = await artifacts.listWorkspace(run.id).catch(() => [])
      const artifact = (artifactId: string, name: string, part: Task["artifacts"][number]["parts"][number]) => ({
        artifactId,
        name,
        description: "",
        parts: [part],
        metadata: undefined,
        extensions: [],
      })
      return [
        ...(run.answer ? [artifact(`${run.id}-answer`, "answer", text(run.answer))] : []),
        ...files.map((file) =>
          artifact(file.id, file.filename, {
            content: {
              $case: "url",
              value: `${origin}${Api.path(Api.routes.run.download.path, { runID: run.id, artifactID: file.id })}`,
            },
            filename: file.filename,
            mediaType: file.mediaType,
            metadata: undefined,
          }),
        ),
      ]
    }

    /** A task a caller may set notifications on: as for a message, one it owns and can see, with an unbound key. */
    const notifiable = async (taskID: string) => {
      const run = await owned(taskID)
      if (app.workspaces.enforced() && app.workspaces.hides("run", run.id, caller.actor))
        throw new TaskNotFoundError(`Task '${taskID}' was not found`)
      await assertUnbound()
      return run
    }

    const assertUnbound = async () => {
      if (await boundKey(app, caller))
        throw new UnsupportedOperationError("Agent API keys with an integration binding cannot use notifications")
    }

    const refusedSetting = (cause: unknown): never => {
      if (cause instanceof Push.RefusedError) throw new RequestMalformedError(cause.message)
      throw cause
    }

    const pushOwner = { userID: caller.actor.id, ...(caller.agentKey ? { keyID: caller.agentKey.id } : {}) }

    const pushInput = ({ id, url, token, authentication }: TaskPushNotificationConfig): Push.Input => ({
      id,
      url,
      token,
      ...(authentication ? { authentication } : {}),
    })

    /** A setting as A2A reads it back: the token and credentials are never returned. */
    const pushConfig = ({ taskID, id, url, authentication }: Push.View): TaskPushNotificationConfig => ({
      tenant: "",
      id,
      taskId: taskID,
      url,
      token: "",
      authentication: authentication ? { scheme: authentication.scheme, credentials: "" } : undefined,
    })

    /** Starts or answers what a message asks for, with the notification setting it brought, and returns the run's ID. */
    const start = async ({ message, configuration }: SendMessageRequest) => {
      if (!message?.messageId) throw new RequestMalformedError("message.messageId is required")
      if (message.role !== Role.ROLE_USER) throw new RequestMalformedError("message.role must be ROLE_USER")
      const asked = configuration?.taskPushNotificationConfig
      if (!asked) return message.taskId ? answer(message) : begin(message)
      // Refused before anything runs, so an address that cannot be used leaves no run behind.
      if (message.taskId) await notifiable(message.taskId)
      else await assertUnbound()
      const prepared = await options.push.prepare(pushInput(asked), message.taskId || undefined).catch(refusedSetting)
      const runID = message.taskId ? await answer(message) : await begin(message)
      await options.push.save(runID, prepared, pushOwner).catch(refusedSetting)
      await options.notifications.check(runID)
      return runID
    }

    const begin = async (message: Message) => {
      const input = textOf(message)
      if (message.contextId) await assertContinuable(message.contextId)

      // A person who started the run can decide in Chat or here. For an agent key only the platform setting that lets
      // unattended runs wait says someone will, and only an account a person signs in to can be that someone.
      const asksWait = caller.agentKey
        ? app.settings.current().unattended.onAsk === "wait" && (await options.signsIn?.(caller.actor.id)) === true
        : true
      const admit = (sessionID: string | undefined) =>
        app.admitRun(
          // A question is passed back as INPUT_REQUIRED; `asksWait` says whether the other asks wait too.
          { transport: "a2a", ...caller, canAnswer: true, asksWait },
          {
            task: labelled(input, "an A2A caller"),
            agentID: spec.id,
            ...(sessionID === undefined ? {} : { sessionID }),
          },
        )
      const refused = (cause: unknown): never => {
        throw new RequestMalformedError(cause instanceof Error ? cause.message : "The run could not start.")
      }
      let admitted = await admit(message.contextId || undefined).catch(refused)
      // Only an admitted request gets a session, so a refused one leaves nothing behind.
      if (!message.contextId && !caller.agentKey) {
        const session = await app.engine.createSession({ agentID: spec.id }, caller.actor.id)
        admitted = await admit(session.id).catch(refused)
      }
      return (await app.engine.start({ ...admitted.start, ...(traceLink ? { traceLink } : {}) }).catch(refused)).id
    }

    const textOf = (message: Message) => {
      const texts = message.parts.map((part) => (part.content?.$case === "text" ? part.content.value : undefined))
      if (texts.some((value) => value === undefined))
        throw new ContentTypeNotSupportedError("Only text parts are accepted")
      const input = McpEndpoint.CallInput.safeParse({ task: texts.join("\n") })
      if (!input.success) throw new RequestMalformedError(input.error.issues.map((issue) => issue.message).join("; "))
      return input.data.task
    }

    /**
     * Answers what a task waits for with a message. The message ID is kept with the decision, so the same message sent
     * again decides nothing else, not even a request the run made since.
     */
    const answer = async (message: Message) => {
      const run = await owned(message.taskId)
      if (app.workspaces.enforced() && app.workspaces.hides("run", run.id, caller.actor))
        throw new TaskNotFoundError(`Task '${message.taskId}' was not found`)
      if (message.contextId && message.contextId !== (run.sessionID ?? run.id))
        throw new RequestMalformedError("message.contextId is not the context of this task")
      const key = new Bun.CryptoHasher("sha256").update(message.messageId).digest("hex")
      const waits = await waitsOf(run.id)
      if (waits.some((wait) => wait.decision?.key === key)) return run.id
      if (run.status !== "running")
        throw new UnsupportedOperationError(
          "The task has ended and takes no further messages. Send a new one with its contextId.",
        )
      if (await boundKey(app, caller))
        throw new UnsupportedOperationError("Agent API keys with an integration binding cannot answer over A2A")
      const open = openWaits(run, waits)
      const reply = replyOf(message)
      if (reply) return decide(run, open, reply, key)
      const question = open.find((wait) => wait.kind === "question")
      if (!question)
        throw new UnsupportedOperationError(
          open.length
            ? `The task waits for a decision, and this message is none. ${HOW_TO_REPLY}.`
            : "The task takes no further messages until it asks a question",
        )
      const given = labelled(textOf(message), "an A2A caller", "Answer")
      if (given.length > MAX_ANSWER_CHARS)
        throw new RequestMalformedError(
          `Use an answer of at most ${MAX_ANSWER_CHARS - labelled("", "an A2A caller", "Answer").length} characters`,
        )
      return accept(run, question, { action: "answer", data: { answer: given } }, key)
    }

    /**
     * The decision a message makes, when it is one: a single data part, or the exact text. Such a message is never taken
     * as the answer to a question.
     */
    const replyOf = (message: Message): A2aTask.Reply | undefined => {
      const contents = message.parts.map((part) => part.content)
      if (contents.some((content) => content?.$case === "data")) {
        const [content] = contents
        const parsed =
          contents.length === 1 && content?.$case === "data" ? A2aTask.Reply.safeParse(content.value) : undefined
        if (!parsed?.success) throw new RequestMalformedError(`Not a decision. ${HOW_TO_REPLY}.`)
        return parsed.data
      }
      const match = DECISION.exec(textOf(message).trim())
      return match ? { decision: match[1] as A2aTask.Reply["decision"], requestID: match[2]! } : undefined
    }

    /** Decides the one request the reply names, if it is still open and this caller may. */
    const decide = async (run: Run.Info, open: Wait.Info[], reply: A2aTask.Reply, key: string) => {
      const wait = open.find((candidate) => candidate.id === reply.requestID && candidate.kind !== "question")
      if (!wait) throw new UnsupportedOperationError("The task has no open request with that ID")
      if (reply.decision === "reject") {
        const why = reply.message
          ? labelled(reply.message, "an A2A caller", "Reason")
          : "The A2A caller declined this call."
        return accept(
          run,
          wait,
          wait.kind === "connection" ? { action: "rejected" } : { action: "reject", data: { message: why } },
          key,
        )
      }
      if (wait.kind === "connection")
        throw new UnsupportedOperationError("An account is connected in the browser, not by a message")
      if (!mayApprove(run))
        throw new UnsupportedOperationError("This caller cannot approve tool calls. A person can, in Chat.")
      const edit = reply.arguments
      const stored = (wait.request as { arguments: string }).arguments
      // What was hidden only here would come back as the literal mask.
      if (edit?.includes("***") && (await redacted(run, stored)) !== stored)
        throw new RequestMalformedError("Arguments with a hidden value (***) cannot be edited over A2A")
      return accept(run, wait, { action: "once", data: edit ? { edit: { arguments: edit } } : {} }, key)
    }

    /** Stores one reply to a wait, recording that it came over A2A. */
    const accept = async (run: Run.Info, wait: Wait.Info, reply: Wait.Reply, key: string) => {
      // Never as an admin: a caller answers only for the runs it owns.
      const answered = await app.engine.answer(
        wait.id,
        reply,
        {
          id: caller.actor.id,
          admin: false,
          via: { transport: "a2a", ...(caller.agentKey ? { keyID: caller.agentKey.id } : {}) },
        },
        key,
      )
      if (answered.kind === "invalid") throw new RequestMalformedError(answered.error)
      // Refused when something else closed the request first, unless that was another delivery of this message.
      if (answered.kind === "missing" || (answered.kind === "closed" && answered.wait.decision?.key !== key))
        throw new UnsupportedOperationError("That request is already closed")
      return run.id
    }

    /** A context is continued only by its owner, and only when A2A made it and it is idle. */
    const assertContinuable = async (contextID: string) => {
      if (caller.agentKey) throw new UnsupportedOperationError("Agent API keys may only start new contexts")
      const session = await app.engine.store.getSession(contextID)
      const latest = session?.lastRunID ? await app.engine.store.get(session.lastRunID) : undefined
      if (session?.userID !== caller.actor.id || !latest || !owns(latest, spec.id, caller))
        throw new RequestMalformedError("Unknown contextId")
      if (latest.status === "running")
        throw new UnsupportedOperationError("This context is still working on an earlier message")
    }

    /** The task as it stands, then, once it stops, its artifacts and the status it stopped in. */
    async function* follow(runID: string): AsyncGenerator<StreamResponse, void, undefined> {
      const stopping = stopped(runID)
      // Awaited below; a stream abandoned before that must not leave it unhandled.
      stopping.catch(() => undefined)
      yield { payload: { $case: "task", value: await task(await owned(runID)) } }
      const final = await stopping
      for (const artifact of final.artifacts)
        yield {
          payload: {
            $case: "artifactUpdate",
            value: {
              taskId: final.id,
              contextId: final.contextId,
              artifact,
              append: false,
              lastChunk: true,
              metadata: undefined,
            },
          },
        }
      yield {
        payload: {
          $case: "statusUpdate",
          value: { taskId: final.id, contextId: final.contextId, status: final.status, metadata: undefined },
        },
      }
    }

    return {
      getAgentCard: async () => agentCard,
      getAuthenticatedExtendedAgentCard: async () => {
        throw new ExtendedAgentCardNotConfiguredError("There is no extended Agent Card")
      },
      async sendMessage(params: SendMessageRequest) {
        const runID = await start(params)
        if (!params.configuration?.returnImmediately) return stopped(runID)
        return task(await owned(runID))
      },
      async *sendMessageStream(params: SendMessageRequest) {
        yield* follow(await start(params))
      },
      async getTask(params: GetTaskRequest) {
        return task(await owned(params.id))
      },
      async *resubscribe(params: SubscribeToTaskRequest) {
        const run = await owned(params.id)
        if (run.status !== "running") throw new UnsupportedOperationError("The task has already ended")
        yield* follow(run.id)
      },
      async cancelTask(params: CancelTaskRequest) {
        const run = await owned(params.id)
        if (run.status !== "running") throw new TaskNotCancelableError("The task has already ended")
        // Ending the wait also drops the subscriptions, so a run that never ends leaves nothing behind.
        const waiting = new AbortController()
        const limit = Promise.withResolvers<void>()
        const timer = setTimeout(limit.resolve, cancelWaitMs)
        const ended = stopped(run.id, { signal: waiting.signal, untilEnded: true }).catch((cause: unknown) => {
          if (!waiting.signal.aborted)
            console.error("Watching an A2A run failed:", cause instanceof Error ? cause.message : cause)
        })
        // The limit covers the cancel too: taking over a dead process's run can be slow.
        await Promise.race([app.engine.cancelAnywhere(run.id).then(() => ended), limit.promise]).finally(() => {
          clearTimeout(timer)
          waiting.abort()
        })
        return task(await owned(run.id))
      },
      async listTasks(params: ListTasksRequest): Promise<ListTasksResponse> {
        const size = Math.min(Math.max(params.pageSize ?? PAGE_SIZE, 1), MAX_PAGE_SIZE)
        const after = params.statusTimestampAfter
        const readable = await app.projects.readable(await app.engine.store.listByUser(caller.actor.id), caller.actor)
        const all = readable.filter(
          (run) => owns(run, spec.id, caller) && (!params.contextId || (run.sessionID ?? run.id) === params.contextId),
        )
        const tasks = (await Promise.all(all.map((run) => task(run, false)))).filter(
          (item) =>
            (!params.status || item.status!.state === params.status) &&
            (!after || Date.parse(item.status!.timestamp!) >= Date.parse(after)),
        )
        // Newest first; the page token is the last ID of the page before, and IDs sort by creation.
        const rest = params.pageToken ? tasks.filter((item) => item.id < params.pageToken) : tasks
        const page = rest.slice(0, size)
        return {
          tasks: params.includeArtifacts
            ? await Promise.all(page.map(async (item) => task(await owned(item.id))))
            : page,
          nextPageToken: rest.length > size ? page.at(-1)!.id : "",
          pageSize: size,
          totalSize: tasks.length,
        }
      },
      async createTaskPushNotificationConfig(params: TaskPushNotificationConfig) {
        const run = await notifiable(params.taskId)
        const prepared = await options.push.prepare(pushInput(params), run.id).catch(refusedSetting)
        const view = await options.push.save(run.id, prepared, pushOwner).catch(refusedSetting)
        // A task that already waits or has ended is told now.
        await options.notifications.check(run.id)
        return pushConfig(view)
      },
      async getTaskPushNotificationConfig(params: GetTaskPushNotificationConfigRequest) {
        const run = await notifiable(params.taskId)
        const found = await options.push.get(run.id, params.id)
        if (!found) throw new TaskNotFoundError(`Task '${params.taskId}' has no notification setting with that ID`)
        return pushConfig(found)
      },
      async listTaskPushNotificationConfigs(params: ListTaskPushNotificationConfigsRequest) {
        const run = await notifiable(params.taskId)
        return { configs: (await options.push.list(run.id)).map(pushConfig), nextPageToken: "" }
      },
      async deleteTaskPushNotificationConfig(params: DeleteTaskPushNotificationConfigRequest) {
        const run = await notifiable(params.taskId)
        await options.push.delete(run.id, params.id)
      },
    }
  }
}

const NOTIFIED = {
  [TaskState.TASK_STATE_INPUT_REQUIRED]: "waiting",
  [TaskState.TASK_STATE_AUTH_REQUIRED]: "auth_required",
  [TaskState.TASK_STATE_COMPLETED]: "completed",
  [TaskState.TASK_STATE_FAILED]: "failed",
  [TaskState.TASK_STATE_CANCELED]: "canceled",
} as const

/**
 * What a caller is notified of: the state and status text `GetTask` gives it now, never the data part. Undefined while
 * the task only works.
 */
export async function updateOf(
  app: Builder.Info,
  run: Run.Info,
  caller: Caller,
  chatURL: string | undefined,
): Promise<Push.Update | undefined> {
  const status = await reading(app, caller, chatURL).statusOf(run)
  const state = NOTIFIED[status.state as keyof typeof NOTIFIED]
  if (!state) return undefined
  const content = status.message?.parts[0]?.content
  const message = content?.$case === "text" ? { messageID: status.message!.messageId, text: content.value } : undefined
  return {
    taskID: run.id,
    contextID: run.sessionID ?? run.id,
    timestamp: status.timestamp!,
    state,
    ...(message ? { message } : {}),
  } as Push.Update
}

/** Whether a run is a task of this caller on this agent: a key reads its own, a person their own. */
export function owns(run: Run.Info, agentID: string, caller: Caller) {
  return (
    run.agentID === agentID &&
    run.origin?.kind === "a2a" &&
    !run.parentRunID &&
    (caller.agentKey ? run.origin.keyID === caller.agentKey.id : run.userID === caller.actor.id)
  )
}

/** Whether the caller is an agent key that was ever given an integration binding, revoked or not. */
export async function boundKey(app: Builder.Info, caller: Caller) {
  return (
    caller.agentKey !== undefined &&
    (await app.integrations
      .authorize({ kind: "agent_key", keyID: caller.agentKey.id as never }, "start")
      .then((binding) => binding !== undefined)
      .catch(() => true))
  )
}

/** How one caller sees where a task stands. The endpoint and the notifications both read it here, so they agree. */
function reading(app: Builder.Info, caller: Caller, chatURL: string | undefined) {
  /** A run and every run it delegated to, any of which may be the one asking. */
  const family = async (runID: string): Promise<string[]> => [
    runID,
    ...(await Promise.all((await app.engine.store.children(runID)).map((child) => family(child.id)))).flat(),
  ]

  /** One reading of every wait of a task, so that what was answered and what is open agree. */
  const waitsOf = async (runID: string) =>
    (await Promise.all((await family(runID)).map((id) => app.engine.store.waits({ runID: id })))).flat()

  /** What the task still waits for that a message of this caller could move on, oldest first. */
  const openWaits = (run: Run.Info, waits: Wait.Info[]) => {
    if (run.status !== "running" || run.origin?.kind !== "a2a" || run.origin.canAnswer === false) return []
    const { asksWait } = run.origin
    return waits
      .filter(
        (wait) =>
          (wait.kind === "question" || (asksWait && (wait.kind === "approval" || wait.kind === "connection"))) &&
          !wait.role &&
          wait.status === "pending" &&
          Date.parse(wait.expiresAt) > Date.now() &&
          wait.actor === caller.actor.id,
      )
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  /** Approving is for the signed-in user of the run, as in Chat. An agent key never does, whatever it sends. */
  const mayApprove = (run: Run.Info) => !caller.agentKey && run.userID === caller.actor.id

  /** The page of Chat that shows what this run waits for. */
  const chatPage = (run: Run.Info) =>
    chatURL
      ? `${chatURL.replace(/\/+$/, "")}/${run.sessionID ? `?chat=${encodeURIComponent(run.sessionID)}` : "?view=runs"}`
      : undefined

  const redacted = (run: Run.Info, value: string) =>
    Screen.scrub({ guards: OUTBOUND, secrets: () => [] }, value, { runID: run.id })

  /** The status message's parts for one wait: the text, and for a decision what a program needs to make it. */
  const waitParts = async (run: Run.Info, wait: Wait.Info) => {
    if (wait.kind === "question") return [text(await redacted(run, questionText(wait)))]
    const url = chatPage(run)
    const decline = `To decline, send exactly: reject ${wait.id}`
    if (wait.kind === "connection") {
      const request = wait.request as { tool: string; toolbox: string }
      const pending: A2aTask.Pending = {
        type: "connection",
        requestID: wait.id,
        tool: request.tool,
        toolbox: await redacted(run, request.toolbox),
        expiresAt: wait.expiresAt,
        ...(url ? { url } : {}),
      }
      const where = url ?? "Yellow Duck Chat"
      return [
        text(
          [
            `The ${pending.toolbox} account is not connected, and ${pending.tool} needs it.`,
            `A person signed in as the run's user connects it here: ${where}`,
            "Do not send a password, key or token in a message. The task continues once the account is connected.",
            decline,
          ].join("\n"),
        ),
        data(pending),
      ]
    }
    const request = wait.request as { tool: string; arguments: string; resources: string[] }
    const pending: A2aTask.Pending = {
      type: "approval",
      requestID: wait.id,
      tool: request.tool,
      resources: await Promise.all(request.resources.map((resource) => redacted(run, resource))),
      arguments: await redacted(run, request.arguments),
      expiresAt: wait.expiresAt,
      canApprove: mayApprove(run),
      ...(url ? { url } : {}),
    }
    return [
      text(
        [
          `Approval is needed to run ${pending.tool}.`,
          `Resources: ${pending.resources.join(", ") || "none"}`,
          `Arguments: ${pending.arguments}`,
          ...(pending.canApprove
            ? [`To approve this one call, send exactly: approve ${wait.id}`]
            : [`You cannot approve it. A person can, here: ${url ?? "Yellow Duck Chat"}`]),
          decline,
        ].join("\n"),
      ),
      data(pending),
    ]
  }

  /** An answer that was cut off, or that completion rules did not accept, is not a success. */
  const statusOf = async (run: Run.Info): Promise<NonNullable<Task["status"]>> => {
    const flagged =
      run.stopReason === "criteria_unmet" ||
      run.stopReason === "criteria_unverified" ||
      run.stopReason === "output_limit"
    const waiting = run.status === "running" ? openWaits(run, await waitsOf(run.id))[0] : undefined
    const state =
      run.status === "running"
        ? waiting
          ? waiting.kind === "connection"
            ? TaskState.TASK_STATE_AUTH_REQUIRED
            : TaskState.TASK_STATE_INPUT_REQUIRED
          : TaskState.TASK_STATE_WORKING
        : run.status === "completed" && !flagged
          ? TaskState.TASK_STATE_COMPLETED
          : run.status === "aborted"
            ? TaskState.TASK_STATE_CANCELED
            : TaskState.TASK_STATE_FAILED
    const contextId = run.sessionID ?? run.id
    const note = waiting
      ? { id: waiting.id, parts: await waitParts(run, waiting) }
      : state === TaskState.TASK_STATE_FAILED
        ? {
            id: `${run.id}-status`,
            parts: [text([`The run ended as ${run.status}.`, ...(run.warnings ?? [])].join(" "))],
          }
        : undefined
    return {
      state,
      timestamp: waiting?.createdAt ?? run.finishedAt ?? run.createdAt,
      message: note
        ? {
            messageId: note.id,
            contextId,
            taskId: run.id,
            role: Role.ROLE_AGENT,
            parts: note.parts,
            metadata: undefined,
            extensions: [],
            referenceTaskIds: [],
          }
        : undefined,
    }
  }

  return { waitsOf, openWaits, mayApprove, redacted, statusOf }
}

/** The events after which a task may be waiting for a person. */
const ASKS: ReadonlySet<string> = new Set(["input.requested", "permission.asked", "connection.required"])

/** The question, and its choices when the agent gave some; any text answers it. */
function questionText(wait: Wait.Info) {
  const { question, choices } = wait.request as { question: string; choices?: string[] }
  return choices?.length ? `${question}\n\nChoices:\n${choices.map((choice) => `- ${choice}`).join("\n")}` : question
}

function text(value: string): Task["artifacts"][number]["parts"][number] {
  return { content: { $case: "text", value }, filename: "", mediaType: "text/plain", metadata: undefined }
}

function data(value: A2aTask.Pending): Task["artifacts"][number]["parts"][number] {
  return { content: { $case: "data", value }, filename: "", mediaType: "application/json", metadata: undefined }
}

/** The JSON-RPC ID of a request body, for an error raised before the SDK reads it. */
function requestID(body: string): string | number | null {
  try {
    const id = (JSON.parse(body) as { id?: unknown } | null)?.id
    return typeof id === "string" || typeof id === "number" ? id : null
  } catch {
    return null
  }
}

/** An SSE response of JSON-RPC results. Going away stops only the stream: the task keeps running. */
function stream(first: IteratorResult<unknown>, rest: AsyncGenerator<unknown>) {
  const encoder = new TextEncoder()
  const state = { open: true }
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (value: string) => {
        if (state.open) controller.enqueue(encoder.encode(value))
      }
      const heartbeat = setInterval(() => write(Sse.heartbeat), 15_000)
      try {
        if (!first.done) write(formatSSEEvent(first.value))
        for await (const event of rest) write(formatSSEEvent(event))
      } catch (cause) {
        console.error("A2A stream failed:", cause instanceof Error ? cause.message : cause)
      } finally {
        clearInterval(heartbeat)
        if (state.open) {
          state.open = false
          controller.close()
        }
      }
    },
    cancel() {
      state.open = false
    },
  })
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
