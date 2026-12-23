import type { Artifact } from "@xone/contracts/artifact";
import type { Connection } from "@xone/contracts/connection";
import type { Event } from "@xone/contracts/event";
import type { Knowledge } from "@xone/contracts/knowledge";
import type { Permission } from "@xone/contracts/permission";
import type { Presentation } from "@xone/contracts/presentation";
import type { Run } from "@xone/contracts/run";
import type { TokenUsage } from "@xone/contracts/token-usage";
import { toolIssue } from "@xone/ui/components/run-tool-issues";

export type TraceItem =
  | {
      kind: "thought";
      step: number;
      text: string;
      usage: TokenUsage.Info | null;
    }
  | {
      kind: "tool";
      step: number;
      callID: string;
      tool: string;
      arguments: string;
      /** An ask can outlive its run without receiving a reply. */
      permission:
        | { state: "pending"; request: Permission.Request }
        | { state: "unanswered"; request: Permission.Request }
        | {
            state: Permission.Reply;
            timedOut: boolean;
            /** The run was unattended, so the ask was rejected without waiting for a person. */
            unattended?: true;
            message?: string;
            remembered?: true;
            edit?: { original: string; edited: string };
          }
        | null;
      /** A connect ask pauses the call like a permission ask and can outlive its run. */
      connection?:
        | { state: "pending"; request: Connection.Request }
        | { state: "unanswered"; request: Connection.Request }
        | {
            state: Connection.Outcome;
            request: Connection.Request;
            connectionID?: string;
          }
        | null;
      /** A built-in `ask_user` question asked through this call. */
      input?:
        | { state: "pending"; request: Permission.Question }
        | {
            state: "answered";
            request: Permission.Question;
            requestID: string;
            answer: string | null;
            timedOut: boolean;
            /** The run was unattended, so the question ended without waiting for a person. */
            unattended?: true;
          }
        | { state: "unanswered"; request: Permission.Question };
      output?: string;
      isError?: boolean;
      /** What the permission gate recorded on the result. */
      approval?: Event.Of<"tool.finished">["approval"];
      /** Why the call never ran, when it did not. */
      notRun?: Event.NotRun;
      durationMs?: number;
      /** The run ended before a result arrived. */
      interrupted?: true;
      /** Set when this call delegated to a subagent (the `task` tool). */
      subagent?: {
        childRunID: string;
        agent: string;
        status?: Run.Status;
        usage?: TokenUsage.Info;
      };
    }
  | { kind: "compacted"; removedMessages: number }
  /** The process running this died; the run continued after `step` in another one. */
  | { kind: "resumed"; step: number }
  | {
      kind: "retried";
      step: number;
      attempt: number;
      delayMs: number;
      reason: string;
      message: string;
    }
  | {
      kind: "switched";
      step: number;
      from: string;
      to: string;
      reason: string;
    }
  | {
      kind: "loop";
      step: number;
      repeats: number;
      action: "nudged" | "stopped";
    }
  | {
      kind: "guard";
      stage: "input" | "tool.input" | "tool.output" | "output" | "memory.write";
      guardrailID: string;
      version: number;
      action: "redact" | "block" | "trip";
      reason: string;
      callID?: string;
    }
  | {
      kind: "memory";
      action: "saved" | "updated" | "forgotten";
      id: string;
      namespace: string;
      text?: string;
    }
  | {
      kind: "budget";
      step: number;
      limit: "tokens" | "cost" | "quota";
      used: number;
      max: number;
    };

export interface RunView {
  runID: string;
  task: string;
  agent: string;
  sessionID: string | null;
  parentRunID: string | null;
  /** The last event folded in: where to resume after a dropped connection. */
  lastSeq: number;
  /** The event sequence that identifies the current server execution. */
  resumedAtSeq: number;
  /** When the current activity began, by the server's clock. */
  since: string;
  trace: TraceItem[];
  artifacts?: Artifact.Info[];
  artifactListFailed?: boolean;
  /** Source passages the run's knowledge tools returned, shown with the answer. */
  citations?: Knowledge.Citation[];
  /** The validated structured result. */
  output?: unknown;
  warnings?: string[];
  answer: string | null;
  presentation?: Presentation.Info;
  /** The model's text for the step in progress, from live deltas; replaced by `step.finished`. */
  typing: { step: number; text: string } | null;
  status: Run.Status | "running";
  /** The recorded reason the run ended. */
  stopReason?: Run.StopReason;
  error: string | null;
  steps: number;
  toolCalls: number;
  toolErrors: number;
  usage: TokenUsage.Info | null;
}

/** An empty view for a stored run; its events fill it in. */
export function fromInfo(info: Run.Info): RunView {
  return updateRunInfo(
    {
      runID: info.id,
      task: info.task,
      agent: info.agent,
      sessionID: info.sessionID,
      parentRunID: info.parentRunID,
      lastSeq: 0,
      resumedAtSeq: 0,
      since: info.createdAt,
      trace: [],
      answer: null,
      typing: null,
      status: "running",
      error: null,
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: null,
    },
    info,
  );
}

export function updateRunInfo(run: RunView, info: Run.Info): RunView {
  if (info.status === "running" || run.status !== "running") return run;
  return {
    ...run,
    status: info.status,
    ...(info.stopReason ? { stopReason: info.stopReason } : {}),
    answer: info.answer,
    presentation: info.status === "completed" ? info.presentation : undefined,
    steps: info.steps,
    toolCalls: info.toolCalls,
    toolErrors: info.toolErrors,
    usage: info.usage,
    ...(info.citations ? { citations: info.citations } : {}),
    ...(info.output === undefined ? {} : { output: info.output }),
    ...(info.warnings ? { warnings: info.warnings } : {}),
    typing: null,
  };
}

export type ToolItem = Extract<TraceItem, { kind: "tool" }>;

export interface QuestionExchange {
  item: ToolItem;
  request: Permission.Question;
  state: "answered" | "unanswered";
  answer: string | null;
  timedOut: boolean;
  /** The model's text from the step that asked the question, shown above the question in the transcript. */
  text?: string;
}

/** Answered and unanswered ask_user questions, with the text written beside each question. */
export function questionExchanges(run: RunView): QuestionExchange[] {
  return run.trace.flatMap((item) => {
    if (item.kind !== "tool" || !item.input || item.input.state === "pending")
      return [];
    const text = run.trace.find(
      (entry): entry is Extract<TraceItem, { kind: "thought" }> =>
        entry.kind === "thought" && entry.step === item.step,
    )?.text;
    return [
      item.input.state === "answered"
        ? {
            item,
            request: item.input.request,
            state: "answered" as const,
            answer: item.input.answer,
            timedOut: item.input.timedOut,
            ...(text ? { text } : {}),
          }
        : {
            item,
            request: item.input.request,
            state: "unanswered" as const,
            answer: null,
            timedOut: false,
            ...(text ? { text } : {}),
          },
    ];
  });
}

/** Where one tool call stands. A rejection outranks the error result that follows it. */
export type ToolState =
  "running" | "waiting" | "interrupted" | "done" | "error" | "rejected";

export function toolState(item: ToolItem): ToolState {
  if (
    item.permission?.state === "pending" ||
    item.connection?.state === "pending" ||
    item.input?.state === "pending"
  )
    return "waiting";
  const issue = toolIssue(toolFacts(item), false);
  if (issue === "declined" || issue === "blocked" || issue === "notConnected")
    return "rejected";
  if (item.output === undefined) {
    return item.interrupted ? "interrupted" : "running";
  }
  if (issue === "notRun") return "interrupted";
  return issue === "failed" ? "error" : "done";
}

/** A trace call in the shape the shared result views read. */
export function toolFacts(item: ToolItem) {
  return {
    id: `${item.step}:${item.callID}`,
    tool: item.tool,
    output: item.output,
    isError: item.isError,
    approval: item.approval,
    notRun: item.notRun,
    declined: item.permission?.state === "reject",
    notConnected:
      item.connection?.state === "rejected" ||
      item.connection?.state === "timed_out" ||
      item.connection?.state === "cancelled",
  };
}

export type Activity =
  | { kind: "thinking" }
  | { kind: "retrying"; attempt: number }
  | { kind: "running"; calls: ToolItem[] }
  | { kind: "waiting" }
  | { kind: "responding" };

/** What a run is doing now; null once it has ended. */
export function currentActivity(run: RunView): Activity | null {
  if (run.status !== "running") return null;
  if (pendingApprovals(run) > 0 || pendingConnections(run) > 0)
    return { kind: "waiting" };
  if (run.typing) return { kind: "responding" };
  const calls = runningCalls(run.trace);
  if (calls.length > 0) return { kind: "running", calls };
  const last = run.trace.at(-1);
  return last?.kind === "retried"
    ? { kind: "retrying", attempt: last.attempt }
    : { kind: "thinking" };
}

function runningCalls(trace: TraceItem[]) {
  return trace.filter(
    (item): item is ToolItem =>
      item.kind === "tool" && toolState(item) === "running",
  );
}

/** What the agent said it would do in the step in progress. It stays in the reply until the next step speaks. */
export function currentPlan(run: RunView) {
  if (run.status !== "running" || run.typing) return undefined;
  return run.trace.findLast(
    (item): item is Extract<TraceItem, { kind: "thought" }> =>
      item.kind === "thought" && item.step === run.steps,
  );
}

/** How many tool calls in this run wait for a person to approve them or answer a question. */
export function pendingApprovals(run: RunView): number {
  if (run.status !== "running") return 0;
  return run.trace.filter(
    (item) =>
      item.kind === "tool" &&
      (item.permission?.state === "pending" || item.input?.state === "pending"),
  ).length;
}

/** How many tool calls in this run wait for a person to connect an account. */
export function pendingConnections(run: RunView): number {
  if (run.status !== "running") return 0;
  return run.trace.filter(
    (item) => item.kind === "tool" && item.connection?.state === "pending",
  ).length;
}

function patchTool(
  trace: TraceItem[],
  matches: (item: ToolItem) => boolean,
  patch: (item: ToolItem) => Partial<ToolItem>,
): TraceItem[] {
  return trace.map((item) =>
    item.kind === "tool" && matches(item) ? { ...item, ...patch(item) } : item,
  );
}

function sameCall({ step, callID }: Pick<ToolItem, "step" | "callID">) {
  return (item: ToolItem) => item.step === step && item.callID === callID;
}

/** Whether an event is stored (has a `seq`) rather than live-only. */
export function isStored(event: Event.Streamed): event is Event.Info {
  return "seq" in event;
}

/** Folds one server event into the run's view. Pure, so it is easy to test. */
export function applyEvent(run: RunView, event: Event.Streamed): RunView {
  // Live-only events have no seq: they never move `lastSeq` and a reconnect does not replay them.
  if (!isStored(event)) return applyLive(run, event);
  // A replay after a reconnect may repeat events already folded in.
  if (event.seq <= run.lastSeq) return run;
  const next = { ...run, lastSeq: event.seq, since: event.time };
  switch (event.type) {
    case "run.started":
      return next;
    case "run.resumed": {
      // Approvals asked by the dead process can no longer be answered: show them like an ask that timed out.
      const interrupted = new Set(event.interruptedCalls);
      return {
        ...next,
        resumedAtSeq: event.seq,
        trace: [
          ...next.trace.map((item) => {
            if (
              item.kind !== "tool" ||
              item.step !== event.fromStep ||
              !interrupted.has(item.callID)
            )
              return item;
            const permission =
              item.permission?.state === "pending"
                ? { state: "reject" as const, timedOut: true }
                : item.permission;
            const connection =
              item.connection?.state === "pending"
                ? {
                    state: "unanswered" as const,
                    request: item.connection.request,
                  }
                : item.connection;
            const input =
              item.input?.state === "pending"
                ? { state: "unanswered" as const, request: item.input.request }
                : item.input;
            if (
              permission === item.permission &&
              connection === item.connection &&
              input === item.input
            )
              return item;
            return {
              ...item,
              permission,
              ...(connection === undefined ? {} : { connection }),
              ...(input === undefined ? {} : { input }),
            };
          }),
          { kind: "resumed", step: event.fromStep },
        ],
      };
    }
    case "step.finished":
      return {
        ...next,
        // The step's recorded text replaces its live deltas, which a reconnect may have left incomplete. An answer
        // stays on screen until run.finished carries it.
        typing:
          event.finishReason !== "tool_calls" && event.text
            ? { step: event.step, text: event.text }
            : null,
        steps: event.step,
        // Text beside tool calls is the model's plan. Text without them is the answer, which run.finished carries.
        trace:
          event.text && event.finishReason === "tool_calls"
            ? [
                ...next.trace,
                {
                  kind: "thought",
                  step: event.step,
                  text: event.text,
                  usage: event.usage,
                },
              ]
            : next.trace,
      };
    case "tool.called":
      return {
        ...next,
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "tool",
            step: event.step,
            callID: event.callID,
            tool: event.tool,
            arguments: event.arguments,
            permission: null,
          },
        ],
      };
    case "permission.asked": {
      // The engine publishes an ask just after recording its call. Older events have no step.
      const call = next.trace.findLast(
        (item) => item.kind === "tool" && item.callID === event.request.callID,
      );
      if (!call) return next;
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item === call,
          () => ({
            permission: { state: "pending", request: event.request },
          }),
        ),
      };
    }
    case "permission.replied":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) =>
            item.permission?.state === "pending" &&
            item.permission.request.id === event.requestID,
          () => ({
            permission: {
              state: event.reply,
              timedOut: event.timedOut,
              ...(event.unattended ? { unattended: true } : {}),
              ...(event.message ? { message: event.message } : {}),
              ...(event.remembered ? { remembered: true } : {}),
              ...(event.edit ? { edit: event.edit } : {}),
            },
          }),
        ),
      };
    case "input.requested": {
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item.callID === event.request.callID,
          () => ({
            input: { state: "pending", request: event.request },
          }),
        ),
      };
    }
    case "input.replied":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) =>
            item.input?.state === "pending" &&
            item.input.request.id === event.requestID,
          (item) => {
            if (item.input?.state !== "pending") return {};
            return {
              input: {
                state: "answered",
                request: item.input.request,
                requestID: event.requestID,
                answer: event.answer,
                timedOut: event.timedOut,
                ...(event.unattended ? { unattended: true } : {}),
              },
            };
          },
        ),
      };
    case "connection.required": {
      // The engine publishes a connect ask just after recording its call.
      const call = next.trace.findLast(
        (item) => item.kind === "tool" && item.callID === event.request.callID,
      );
      if (!call) return next;
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item === call,
          () => ({
            connection: { state: "pending", request: event.request },
          }),
        ),
      };
    }
    case "connection.resolved":
      return {
        ...next,
        trace: next.trace.map((item) =>
          item.kind === "tool" &&
          item.connection?.state === "pending" &&
          item.connection.request.id === event.requestID
            ? {
                ...item,
                connection: {
                  state: event.outcome,
                  request: item.connection.request,
                  ...(event.connectionID
                    ? { connectionID: event.connectionID }
                    : {}),
                },
              }
            : item,
        ),
      };
    case "tool.finished": {
      const trace = patchTool(next.trace, sameCall(event), (item) => ({
        ...(event.notRun ? { notRun: event.notRun } : {}),
        // Cancelling answered the ask with a `reject` nobody gave, so it is not shown as a decision.
        ...(event.notRun === "cancelled" && item.permission?.state === "reject"
          ? { permission: null }
          : {}),
        output: event.output,
        isError: event.isError,
        durationMs: event.durationMs,
        ...(event.approval ? { approval: event.approval } : {}),
      }));
      return {
        ...next,
        // Calls that ran beside this one are still the same activity.
        since: runningCalls(trace).length > 0 ? run.since : event.time,
        trace,
      };
    }
    case "memory.saved":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "saved",
            id: event.id,
            namespace: event.namespace,
            text: event.text,
          },
        ],
      };
    case "memory.updated":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "updated",
            id: event.id,
            namespace: event.namespace,
            text: event.text,
          },
        ],
      };
    case "memory.forgotten":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "forgotten",
            id: event.id,
            namespace: event.namespace,
          },
        ],
      };
    case "context.compacted":
      return {
        ...next,
        trace: [
          ...next.trace,
          { kind: "compacted", removedMessages: event.removedMessages },
        ],
      };
    case "model.retried":
      return {
        ...next,
        // The retry streams the step again from its start.
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "retried",
            step: event.step,
            attempt: event.attempt,
            delayMs: event.delayMs,
            reason: event.reason,
            message: event.message,
          },
        ],
      };
    case "model.switched":
      return {
        ...next,
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "switched",
            step: event.step,
            from: event.from,
            to: event.to,
            reason: event.reason,
          },
        ],
      };
    case "loop.detected":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "loop",
            step: event.step,
            repeats: event.repeats,
            action: event.action,
          },
        ],
      };
    case "guardrail.tripped":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "guard",
            stage: event.stage,
            guardrailID: event.guardrailID,
            version: event.version,
            action: event.action,
            reason: event.reason,
            ...(event.callID ? { callID: event.callID } : {}),
          },
        ],
      };
    case "subagent.started":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), () => ({
          subagent: { childRunID: event.childRunID, agent: event.agent },
        })),
      };
    case "subagent.finished":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), (item) => ({
          subagent: {
            agent: item.subagent?.agent ?? "",
            childRunID: event.childRunID,
            status: event.status,
            usage: event.usage,
          },
        })),
      };
    case "budget.exceeded":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "budget",
            step: event.step,
            limit: event.limit,
            used: event.used,
            max: event.max,
          },
        ],
      };
    case "run.failed":
      return { ...next, error: event.message };
    case "run.finished":
      return {
        ...next,
        trace: next.trace.map((item) => {
          if (item.kind !== "tool") return item;
          const { permission, connection, input } = item;
          if (
            item.output !== undefined &&
            permission?.state !== "pending" &&
            connection?.state !== "pending" &&
            input?.state !== "pending"
          )
            return item;
          return {
            ...item,
            ...(item.output === undefined ? { interrupted: true } : {}),
            permission:
              permission?.state === "pending"
                ? { state: "unanswered", request: permission.request }
                : permission,
            ...(connection?.state === "pending"
              ? {
                  connection: {
                    state: "unanswered",
                    request: connection.request,
                  },
                }
              : {}),
            input:
              input?.state === "pending"
                ? { state: "unanswered", request: input.request }
                : input,
          };
        }),
        typing: null,
        status: event.status,
        ...(event.stopReason ? { stopReason: event.stopReason } : {}),
        // The failure message is already in `error`; do not show it again as the answer.
        answer:
          event.status === "failed" && next.error !== null
            ? null
            : event.answer,
        ...(event.output === undefined ? {} : { output: event.output }),
        ...(event.warnings ? { warnings: event.warnings } : {}),
        presentation:
          event.status === "completed" ? event.presentation : undefined,
        ...(event.citations
          ? { citations: event.citations }
          : next.citations
            ? { citations: next.citations }
            : {}),
        steps: event.steps,
        toolCalls: event.toolCalls,
        toolErrors: event.toolErrors,
        usage: event.usage,
      };
  }
}

function applyLive(run: RunView, event: Event.Ephemeral): RunView {
  // A late delta must not bring text back after the final content replaced it.
  // Nor for a step whose recorded text already replaced its deltas.
  if (run.status !== "running" || event.step <= run.steps) return run;
  return {
    ...run,
    typing: {
      step: event.step,
      text:
        (run.typing?.step === event.step ? run.typing.text : "") + event.delta,
    },
  };
}
