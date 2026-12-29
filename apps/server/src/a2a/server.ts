export * as A2a from "./server"

import {
  AgentCard,
  formatSSEEvent,
  A2A_VERSION_HEADER,
  Role,
  TaskState,
  type CancelTaskRequest,
  type GetTaskRequest,
  type ListTasksRequest,
  type ListTasksResponse,
  type Message,
  type SendMessageRequest,
  type StreamResponse,
  type SubscribeToTaskRequest,
  type Task,
} from "@a2a-js/sdk"
import {
  ContentTypeNotSupportedError,
  ExtendedAgentCardNotConfiguredError,
  PushNotificationNotSupportedError,
  RequestMalformedError,
  TaskNotCancelableError,
  TaskNotFoundError,
  UnsupportedOperationError,
} from "@a2a-js/sdk/errors"
import { type A2ARequestHandler, JsonRpcTransportHandler, ServerCallContext, validateVersion } from "@a2a-js/sdk/server"
import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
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

/** The longest answer the engine takes, which the untrusted-input label counts towards. */
const MAX_ANSWER_CHARS = 4000

/** How long a cancel waits for the run to end, which another server process may have to do. */
const CANCEL_WAIT_MS = 10_000

const PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

/**
 * The A2A 1.0 JSON-RPC endpoint of one published agent. A task is a run, read from the engine's own store, so tasks
 * survive restarts and there is no second copy to keep in step. A context is the Yellow Duck session of its runs; an
 * agent API key gets no session, so its context is the run itself and takes no follow-up. A caller reads only tasks it
 * started over A2A: an agent key its own, a person their own.
 *
 * A run that asks a question is `INPUT_REQUIRED` until a message with its task ID answers the stored wait. The engine
 * refuses the approvals and account connections of an A2A run itself, so they never wait for anyone here.
 */
export function a2aHandlers(
  app: Builder.Info,
  artifacts: Artifacts.Service,
  allowedHosts: readonly string[],
  options: { cancelWaitMs?: number; publicOrigin?: string } = {},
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
    const spec = runnable(app, caller).find((candidate) => candidate.id === c.req.param("agentID"))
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
      capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: false, extensions: [] },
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
    const owns = (run: Run.Info) =>
      run.agentID === spec.id &&
      run.origin?.kind === "a2a" &&
      !run.parentRunID &&
      (caller.agentKey ? run.origin.keyID === caller.agentKey.id : run.userID === caller.actor.id)

    const owned = async (id: string) => {
      const run = await app.engine.store.get(id)
      if (!run || !owns(run)) throw new TaskNotFoundError(`Task '${id}' was not found`)
      return run
    }

    /** A run and every run it delegated to, any of which may be the one asking. */
    const family = async (runID: string): Promise<string[]> => [
      runID,
      ...(await Promise.all((await app.engine.store.children(runID)).map((child) => family(child.id)))).flat(),
    ]

    /** One reading of every wait of a task, so that what was answered and what is open agree. */
    const waitsOf = async (runID: string) =>
      (await Promise.all((await family(runID)).map((id) => app.engine.store.waits({ runID: id })))).flat()

    /** The oldest question this caller can still answer. Waits are named in the order they were made. */
    const openQuestion = (run: Run.Info, waits: Wait.Info[]) =>
      run.status !== "running" || (run.origin?.kind === "a2a" && run.origin.canAnswer === false)
        ? undefined
        : waits
            .filter(
              (wait) =>
                wait.kind === "question" &&
                wait.status === "pending" &&
                Date.parse(wait.expiresAt) > Date.now() &&
                wait.actor === caller.actor.id,
            )
            .sort((left, right) => left.id.localeCompare(right.id))[0]

    /**
     * The task once it stops: its run has ended, or (unless `untilEnded`) it asks something only an answer moves on.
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
            if (ended || now.status!.state === TaskState.TASK_STATE_INPUT_REQUIRED) result.resolve(now)
          })
          .catch(result.reject)
      const watch = (id: string) => {
        if (watched.has(id)) return
        watched.add(id)
        void app.engine
          .subscribe(id, 0, (event) => {
            if (event.type === "subagent.started") watch(event.childRunID)
            else if (event.type === "run.finished" && id === runID) check(true)
            else if (event.type === "input.requested" && !options.untilEnded) check(false)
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

    const task = async (run: Run.Info, withArtifacts = true): Promise<Task> => {
      // An answer that was cut off, or that completion rules did not accept, is not a success.
      const flagged =
        run.stopReason === "criteria_unmet" ||
        run.stopReason === "criteria_unverified" ||
        run.stopReason === "output_limit"
      const question = run.status === "running" ? openQuestion(run, await waitsOf(run.id)) : undefined
      const state =
        run.status === "running"
          ? question
            ? TaskState.TASK_STATE_INPUT_REQUIRED
            : TaskState.TASK_STATE_WORKING
          : run.status === "completed" && !flagged
            ? TaskState.TASK_STATE_COMPLETED
            : run.status === "aborted"
              ? TaskState.TASK_STATE_CANCELED
              : TaskState.TASK_STATE_FAILED
      const contextId = run.sessionID ?? run.id
      const note = question
        ? { id: question.id, text: questionText(question) }
        : state === TaskState.TASK_STATE_FAILED
          ? { id: `${run.id}-status`, text: [`The run ended as ${run.status}.`, ...(run.warnings ?? [])].join(" ") }
          : undefined
      return {
        id: run.id,
        contextId,
        status: {
          state,
          timestamp: question?.createdAt ?? run.finishedAt ?? run.createdAt,
          message: note
            ? {
                messageId: note.id,
                contextId,
                taskId: run.id,
                role: Role.ROLE_AGENT,
                parts: [text(note.text)],
                metadata: undefined,
                extensions: [],
                referenceTaskIds: [],
              }
            : undefined,
        },
        artifacts: withArtifacts && run.status !== "running" ? await outputs(run) : [],
        history: [],
        metadata: undefined,
      }
    }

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

    /** Starts the run a message asks for, or answers the one it names, and returns the run's ID. */
    const start = async ({ message, configuration }: SendMessageRequest) => {
      // Accepting one and never calling it would leave the caller waiting.
      if (configuration?.taskPushNotificationConfig)
        throw new PushNotificationNotSupportedError("Push notifications are not supported")
      if (!message?.messageId) throw new RequestMalformedError("message.messageId is required")
      if (message.role !== Role.ROLE_USER) throw new RequestMalformedError("message.role must be ROLE_USER")
      if (message.taskId) return answer(message)
      const input = textOf(message)
      if (message.contextId) await assertContinuable(message.contextId)

      const admit = (sessionID: string | undefined) =>
        app.admitRun(
          // A question is passed back as INPUT_REQUIRED; the engine refuses every approval of an A2A run.
          { transport: "a2a", ...caller, canAnswer: true },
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
     * Answers the open question of a task with a message. The message ID is kept with the decision, so the same message
     * sent again answers nothing else, not even a question the run asked since.
     */
    const answer = async (message: Message) => {
      const run = await owned(message.taskId)
      if (app.workspaces.enforced() && app.workspaces.hides("run", run.id, caller.actor))
        throw new TaskNotFoundError(`Task '${message.taskId}' was not found`)
      if (message.contextId && message.contextId !== (run.sessionID ?? run.id))
        throw new RequestMalformedError("message.contextId is not the context of this task")
      const key = new Bun.CryptoHasher("sha256").update(message.messageId).digest("hex")
      const waits = await waitsOf(run.id)
      if (waits.some((wait) => wait.kind === "question" && wait.decision?.key === key)) return run.id
      if (run.status !== "running")
        throw new UnsupportedOperationError(
          "The task has ended and takes no further messages. Send a new one with its contextId.",
        )
      if (await boundKey())
        throw new UnsupportedOperationError("Agent API keys with an integration binding cannot answer over A2A")
      const question = openQuestion(run, waits)
      const notWaiting = "The task takes no further messages until it asks a question"
      if (!question) throw new UnsupportedOperationError(notWaiting)
      const given = labelled(textOf(message), "an A2A caller", "Answer")
      if (given.length > MAX_ANSWER_CHARS)
        throw new RequestMalformedError(
          `Use an answer of at most ${MAX_ANSWER_CHARS - labelled("", "an A2A caller", "Answer").length} characters`,
        )
      // Never as an admin: a caller answers only for the runs it owns.
      const answered = await app.engine.answer(
        question.id,
        { action: "answer", data: { answer: given } },
        { id: caller.actor.id, admin: false },
        key,
      )
      if (answered.kind === "invalid") throw new RequestMalformedError(answered.error)
      // Refused when something else closed the question first, unless that was another delivery of this message.
      if (answered.kind === "missing" || (answered.kind === "closed" && answered.wait.decision?.key !== key))
        throw new UnsupportedOperationError(notWaiting)
      return run.id
    }

    /** Whether the caller is an agent key that was ever given an integration binding, revoked or not. */
    const boundKey = async () =>
      caller.agentKey !== undefined &&
      (await app.integrations
        .authorize({ kind: "agent_key", keyID: caller.agentKey.id as never }, "start")
        .then((binding) => binding !== undefined)
        .catch(() => true))

    /** A context is continued only by its owner, and only when A2A made it and it is idle. */
    const assertContinuable = async (contextID: string) => {
      if (caller.agentKey) throw new UnsupportedOperationError("Agent API keys may only start new contexts")
      const session = await app.engine.store.getSession(contextID)
      const latest = session?.lastRunID ? await app.engine.store.get(session.lastRunID) : undefined
      if (session?.userID !== caller.actor.id || !latest || !owns(latest))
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

    const noPush = async (): Promise<never> => {
      throw new PushNotificationNotSupportedError("Push notifications are not supported")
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
        const all = (await app.engine.store.listByUser(caller.actor.id)).filter(
          (run) => owns(run) && (!params.contextId || (run.sessionID ?? run.id) === params.contextId),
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
      createTaskPushNotificationConfig: noPush,
      getTaskPushNotificationConfig: noPush,
      listTaskPushNotificationConfigs: noPush,
      deleteTaskPushNotificationConfig: noPush,
    }
  }
}

/** The question, and its choices when the agent gave some; any text answers it. */
function questionText(wait: Wait.Info) {
  const { question, choices } = wait.request as { question: string; choices?: string[] }
  return choices?.length ? `${question}\n\nChoices:\n${choices.map((choice) => `- ${choice}`).join("\n")}` : question
}

function text(value: string): Task["artifacts"][number]["parts"][number] {
  return { content: { $case: "text", value }, filename: "", mediaType: "text/plain", metadata: undefined }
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
