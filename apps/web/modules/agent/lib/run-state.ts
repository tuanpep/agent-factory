import type { Event } from "@xone/contracts/event";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import type { TokenUsage } from "@xone/contracts/token-usage";

export interface HookNote {
  step: number;
  hook: string;
  action: Event.Of<"hook.applied">["action"];
  message?: string;
}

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
      /** Set while the call waits for a person; replaced by the reply. */
      permission:
        | { state: "pending"; request: Permission.Request }
        | { state: Permission.Reply; timedOut: boolean; message?: string }
        | null;
      output?: string;
      isError?: boolean;
      durationMs?: number;
      /** The latest live progress line; only streamed, so it is gone after a reconnect. */
      progress?: string;
      /** Hooks that changed this call. */
      hooks: HookNote[];
      /** Set when this call delegated to a subagent (the `task` tool). */
      subagent?: {
        childRunID: string;
        agent: string;
        status?: Run.Status;
        usage?: TokenUsage.Info;
      };
    }
  | { kind: "compacted"; removedMessages: number }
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
  | ({ kind: "hook" } & HookNote)
  | {
      kind: "budget";
      step: number;
      limit: "tokens" | "cost";
      used: number;
      max: number;
    };

export interface RunView {
  runID: string;
  task: string;
  agent: string;
  sessionID: string | null;
  /** The last event folded in: where to resume after a dropped connection. */
  lastSeq: number;
  trace: TraceItem[];
  answer: string | null;
  /** The typed result of an agent with an output schema. */
  output?: unknown;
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
  return {
    runID: info.id,
    task: info.task,
    agent: info.agent,
    sessionID: info.sessionID,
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
  };
}

export type ToolItem = Extract<TraceItem, { kind: "tool" }>;

/** Where one tool call stands. A rejection outranks the error result that follows it. */
export type ToolState = "running" | "waiting" | "done" | "error" | "rejected";

export function toolState(item: ToolItem): ToolState {
  if (item.permission?.state === "pending") return "waiting";
  if (item.permission?.state === "reject") return "rejected";
  if (item.output === undefined) return "running";
  return item.isError ? "error" : "done";
}

/** How many tool calls in this run wait for a person to approve them. */
export function pendingApprovals(run: RunView): number {
  return run.trace.filter(
    (item) => item.kind === "tool" && item.permission?.state === "pending",
  ).length;
}

function patchTool(
  trace: TraceItem[],
  callID: string,
  patch: Partial<ToolItem>,
): TraceItem[] {
  return trace.map((item) =>
    item.kind === "tool" && item.callID === callID
      ? { ...item, ...patch }
      : item,
  );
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
    case "step.finished":
      return {
        ...next,
        typing: null,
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
        trace: [
          ...next.trace,
          {
            kind: "tool",
            step: event.step,
            callID: event.callID,
            tool: event.tool,
            arguments: event.arguments,
            permission: null,
            hooks: [],
          },
        ],
      };
    case "permission.asked":
      return {
        ...next,
        trace: patchTool(next.trace, event.request.callID, {
          permission: { state: "pending", request: event.request },
        }),
      };
    case "permission.replied":
      return {
        ...next,
        trace: patchTool(next.trace, event.callID, {
          permission: {
            state: event.reply,
            timedOut: event.timedOut,
            ...(event.message ? { message: event.message } : {}),
          },
        }),
      };
    case "tool.finished":
      return {
        ...next,
        trace: patchTool(next.trace, event.callID, {
          output: event.output,
          isError: event.isError,
          durationMs: event.durationMs,
        }),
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
    case "hook.applied": {
      const note: HookNote = {
        step: event.step,
        hook: event.hook,
        action: event.action,
        ...(event.message ? { message: event.message } : {}),
      };
      const target = event.callID
        ? next.trace.find(
            (item): item is ToolItem =>
              item.kind === "tool" && item.callID === event.callID,
          )
        : undefined;
      return target
        ? {
            ...next,
            trace: patchTool(next.trace, target.callID, {
              hooks: [...target.hooks, note],
            }),
          }
        : { ...next, trace: [...next.trace, { kind: "hook", ...note }] };
    }
    case "subagent.started":
      return {
        ...next,
        trace: patchTool(next.trace, event.callID, {
          subagent: { childRunID: event.childRunID, agent: event.agent },
        }),
      };
    case "subagent.finished": {
      const target = next.trace.find(
        (item): item is ToolItem =>
          item.kind === "tool" && item.callID === event.callID,
      );
      return {
        ...next,
        trace: patchTool(next.trace, event.callID, {
          subagent: {
            agent: target?.subagent?.agent ?? "",
            childRunID: event.childRunID,
            status: event.status,
            usage: event.usage,
          },
        }),
      };
    }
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
        typing: null,
        status: event.status,
        answer: event.answer,
        ...(event.output === undefined ? {} : { output: event.output }),
        steps: event.steps,
        toolCalls: event.toolCalls,
        toolErrors: event.toolErrors,
        usage: event.usage,
      };
  }
}

function applyLive(run: RunView, event: Event.Ephemeral): RunView {
  if (event.type === "text.delta")
    return {
      ...run,
      typing: {
        step: event.step,
        text:
          (run.typing?.step === event.step ? run.typing.text : "") +
          event.delta,
      },
    };
  return {
    ...run,
    trace: patchTool(run.trace, event.callID, { progress: event.message }),
  };
}
