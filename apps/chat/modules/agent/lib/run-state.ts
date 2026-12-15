import type { Artifact } from "@xone/contracts/artifact";
import type { Event } from "@xone/contracts/event";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import type { TokenUsage } from "@xone/contracts/token-usage";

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
            message?: string;
            remembered?: true;
          }
        | null;
      output?: string;
      isError?: boolean;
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
      kind: "loop";
      step: number;
      repeats: number;
      action: "nudged" | "stopped";
    }
  | {
      kind: "budget";
      step: number;
      limit: "tokens";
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
  trace: TraceItem[];
  artifacts?: Artifact.Info[];
  artifactListFailed?: boolean;
  answer: string | null;
  /** The model's text for the step in progress, from live deltas; replaced by `step.finished`. */
  typing: { step: number; text: string } | null;
  status: Run.Status | "running";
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
    answer: info.answer,
    steps: info.steps,
    toolCalls: info.toolCalls,
    toolErrors: info.toolErrors,
    usage: info.usage,
    typing: null,
  };
}

export type ToolItem = Extract<TraceItem, { kind: "tool" }>;

/** Where one tool call stands. A rejection outranks the error result that follows it. */
export type ToolState =
  "running" | "waiting" | "interrupted" | "done" | "error" | "rejected";

export function toolState(item: ToolItem): ToolState {
  if (item.permission?.state === "pending") return "waiting";
  if (item.permission?.state === "reject") return "rejected";
  if (item.output === undefined) {
    return item.interrupted ? "interrupted" : "running";
  }
  return item.isError ? "error" : "done";
}

/** How many tool calls in this run wait for a person to approve them. */
export function pendingApprovals(run: RunView): number {
  if (run.status !== "running") return 0;
  return run.trace.filter(
    (item) => item.kind === "tool" && item.permission?.state === "pending",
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
  const next = { ...run, lastSeq: event.seq };
  switch (event.type) {
    case "run.started":
      return next;
    case "run.resumed": {
      // Approvals asked by the dead process can no longer be answered: show them like an ask that timed out.
      const interrupted = new Set(event.interruptedCalls);
      return {
        ...next,
        trace: [
          ...next.trace.map((item) =>
            item.kind === "tool" &&
            item.step === event.fromStep &&
            interrupted.has(item.callID) &&
            item.permission?.state === "pending"
              ? {
                  ...item,
                  permission: { state: "reject" as const, timedOut: true },
                }
              : item,
          ),
          { kind: "resumed", step: event.fromStep },
        ],
      };
    }
    case "step.finished":
      return {
        ...next,
        // An answer stays on screen until run.finished carries it.
        typing: event.finishReason === "tool_calls" ? null : next.typing,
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
              ...(event.message ? { message: event.message } : {}),
              ...(event.remembered ? { remembered: true } : {}),
            },
          }),
        ),
      };
    case "tool.finished":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), () => ({
          output: event.output,
          isError: event.isError,
          durationMs: event.durationMs,
        })),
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
          const { permission } = item;
          if (item.output !== undefined && permission?.state !== "pending")
            return item;
          return {
            ...item,
            ...(item.output === undefined ? { interrupted: true } : {}),
            permission:
              permission?.state === "pending"
                ? { state: "unanswered", request: permission.request }
                : permission,
          };
        }),
        typing: null,
        status: event.status,
        answer: event.answer,
        steps: event.steps,
        toolCalls: event.toolCalls,
        toolErrors: event.toolErrors,
        usage: event.usage,
      };
  }
}

function applyLive(run: RunView, event: Event.Ephemeral): RunView {
  return {
    ...run,
    typing: {
      step: event.step,
      text:
        (run.typing?.step === event.step ? run.typing.text : "") + event.delta,
    },
  };
}
