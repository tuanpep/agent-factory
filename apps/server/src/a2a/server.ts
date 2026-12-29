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
import { Hosts } from "@xone/contracts/hosts"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"
import type { Run } from "@xone/contracts/run"
import { Sse } from "@xone/contracts/sse"
import { Hono } from "hono"
import type { Context } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { type Caller, labelled, runnable, settle } from "../mcp/server"

/** What a run gets instead of waiting for a person: this version of the endpoint cannot pass a question back. */
const UNATTENDED =
  "This run was started over A2A, where no person can approve tools or answer questions. Continue without this."

/** How long a cancel waits for the run to end, which another server process may have to do. */
const CANCEL_WAIT_MS = 10_000

const PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

/**
 * The A2A 1.0 JSON-RPC endpoint of one published agent. A task is a run, read from the engine's own store, so tasks
 * survive restarts and there is no second copy to keep in step. A context is the Yellow Duck session of its runs; an
 * agent API key gets no session, so its context is the run itself and takes no follow-up. A caller reads only tasks it
 * started over A2A: an agent key its own, a person their own.
 */
export function a2aHandlers(
  app: Builder.Info,
  artifacts: Artifacts.Service,
  allowedHosts: readonly string[],
  options: { cancelWaitMs?: number } = {},
) {
  return new Hono()
    .get(Api.routes.a2a.card.path, (c) => {
      const target = resolve(c)
      if (target instanceof Response) return target
      return Http.json(AgentCard.toJSON(card(target.spec, publicOrigin(c.req.raw, allowedHosts))))
    })
    .post(Api.routes.a2a.rpc.path, async (c) => {
      const target = resolve(c)
      if (target instanceof Response) return target
      const text = await c.req.text()
      const context = new ServerCallContext({ requestedVersion: c.req.header(A2A_VERSION_HEADER) })
      const origin = publicOrigin(c.req.raw, allowedHosts)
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
        handler(target.caller, target.spec, origin, agentCard, options.cancelWaitMs ?? CANCEL_WAIT_MS),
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
    cancelWaitMs: number,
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

    /** Refuses what a run would ask a person, and settles when the run has ended. */
    const watch = (runID: string, signal?: AbortSignal) =>
      settle(app.engine, runID, signal, undefined, undefined, UNATTENDED).catch((cause: unknown) =>
        console.error("Watching an A2A run failed:", cause instanceof Error ? cause.message : cause),
      )

    const task = async (run: Run.Info, withArtifacts = true): Promise<Task> => {
      // An answer that was cut off, or that completion rules did not accept, is not a success.
      const flagged =
        run.stopReason === "criteria_unmet" ||
        run.stopReason === "criteria_unverified" ||
        run.stopReason === "output_limit"
      const state =
        run.status === "running"
          ? TaskState.TASK_STATE_WORKING
          : run.status === "completed" && !flagged
            ? TaskState.TASK_STATE_COMPLETED
            : run.status === "aborted"
              ? TaskState.TASK_STATE_CANCELED
              : TaskState.TASK_STATE_FAILED
      const contextId = run.sessionID ?? run.id
      const reason = [`The run ended as ${run.status}.`, ...(run.warnings ?? [])].join(" ")
      return {
        id: run.id,
        contextId,
        status: {
          state,
          timestamp: run.finishedAt ?? run.createdAt,
          message:
            state === TaskState.TASK_STATE_FAILED
              ? {
                  messageId: `${run.id}-status`,
                  contextId,
                  taskId: run.id,
                  role: Role.ROLE_AGENT,
                  parts: [text(reason)],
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

    /** Starts the run a message asks for and returns its ID. */
    const start = async ({ message, configuration }: SendMessageRequest) => {
      // Accepting one and never calling it would leave the caller waiting.
      if (configuration?.taskPushNotificationConfig)
        throw new PushNotificationNotSupportedError("Push notifications are not supported")
      if (!message?.messageId) throw new RequestMalformedError("message.messageId is required")
      if (message.role !== Role.ROLE_USER) throw new RequestMalformedError("message.role must be ROLE_USER")
      if (message.taskId) {
        await owned(message.taskId)
        throw new UnsupportedOperationError("A task takes no further messages. Send a new one with its contextId.")
      }
      const texts = message.parts.map((part) => (part.content?.$case === "text" ? part.content.value : undefined))
      if (texts.some((value) => value === undefined))
        throw new ContentTypeNotSupportedError("Only text parts are accepted")
      const input = McpEndpoint.CallInput.safeParse({ task: texts.join("\n") })
      if (!input.success) throw new RequestMalformedError(input.error.issues.map((issue) => issue.message).join("; "))
      if (message.contextId) await assertContinuable(message.contextId)

      const admit = (sessionID: string | undefined) =>
        app.admitRun(
          { transport: "a2a", ...caller },
          {
            task: labelled(input.data.task, "an A2A caller"),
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
      return (await app.engine.start(admitted.start).catch(refused)).id
    }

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

    /** The task as it stands, then, once the run ends, its artifacts and final status. */
    async function* follow(runID: string): AsyncGenerator<StreamResponse, void, undefined> {
      const ended = watch(runID)
      yield { payload: { $case: "task", value: await task(await owned(runID)) } }
      await ended
      const final = await task(await owned(runID))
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
        const ended = watch(runID)
        if (!params.configuration?.returnImmediately) await ended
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
        const ended = watch(run.id, waiting.signal)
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
          (run) =>
            owns(run) &&
            (!params.contextId || (run.sessionID ?? run.id) === params.contextId) &&
            (!after || Date.parse(run.finishedAt ?? run.createdAt) >= Date.parse(after)),
        )
        const tasks = (await Promise.all(all.map((run) => task(run, false)))).filter(
          (item) => !params.status || item.status!.state === params.status,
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

/**
 * The origin the caller reached us at. Behind a site's `/api` rewrite or a TLS proxy the request names the server's own
 * address, so the forwarded one is used, and only for a host this deployment already allows.
 */
function publicOrigin(request: Request, allowedHosts: readonly string[]) {
  const url = new URL(request.url)
  const first = (name: string) => request.headers.get(name)?.split(",")[0]?.trim()
  const forwarded = first("x-forwarded-host")
  const host = forwarded && Hosts.allowed(forwarded, allowedHosts) ? forwarded : url.host
  const proto = first("x-forwarded-proto")
  return `${proto === "https" || proto === "http" ? `${proto}:` : url.protocol}//${host}`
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
