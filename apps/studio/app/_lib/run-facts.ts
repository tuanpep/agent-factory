import { Event } from "@xone/contracts/event";
import type { Run } from "@xone/contracts/run";
import type { ToolFacts } from "@xone/ui/components/run-tool-issues";

/** What a run stated about its outcome, folded from its snapshot and ordered events. */
export type RunFacts = {
  lastSeq: number;
  status: Run.Info["status"];
  stopReason?: Run.Info["stopReason"];
  /** What the run waits for, from its recorded asks and replies. */
  waiting: readonly Event.Waiting[];
  answer: string | null;
  error: string | null;
  output?: unknown;
  warnings?: string[];
  citations?: Run.Info["citations"];
  calls: (ToolFacts & { id: string; callID: string; tool: string })[];
};

export function runFacts(run: Run.Info, events: Event.Info[]): RunFacts {
  return events.reduce(applyRunEvent, {
    lastSeq: 0,
    status: run.status,
    stopReason: run.stopReason,
    waiting: [],
    answer: run.answer,
    error: null,
    output: run.output,
    warnings: run.warnings,
    citations: run.citations,
    calls: [],
  });
}

/** An overlapping replay changes nothing: events at or below `lastSeq` are ignored. */
export function applyRunEvent(facts: RunFacts, event: Event.Info): RunFacts {
  if (event.seq <= facts.lastSeq) return facts;
  const next = {
    ...facts,
    lastSeq: event.seq,
    // A run already stored as finished waits for nothing, whatever part of its events has arrived.
    waiting:
      facts.status === "running"
        ? Event.applyWaiting(facts.waiting, event)
        : facts.waiting,
  };
  // Call IDs can repeat between steps, so an event belongs to the latest call that has its ID.
  const patch = (
    callID: string,
    change: Partial<RunFacts["calls"][number]>,
  ) => {
    const call = facts.calls.findLast((item) => item.callID === callID);
    return {
      ...next,
      calls: facts.calls.map((item) =>
        item === call ? { ...item, ...change } : item,
      ),
    };
  };
  switch (event.type) {
    case "tool.called":
      return {
        ...next,
        calls: [
          ...facts.calls,
          {
            id: `${event.step}:${event.callID}`,
            callID: event.callID,
            tool: event.tool,
          },
        ],
      };
    case "permission.replied":
      return patch(event.callID, { declined: event.reply === "reject" });
    case "connection.resolved":
      return patch(event.callID, {
        notConnected: event.outcome !== "connected",
      });
    case "tool.finished":
      return patch(event.callID, {
        output: event.output,
        isError: event.isError,
        approval: event.approval,
        notRun: event.notRun,
      });
    case "run.failed":
      return { ...next, error: event.message };
    case "run.finished":
      return {
        ...next,
        status: event.status,
        stopReason: event.stopReason ?? facts.stopReason,
        // The failure message is already in `error`; do not show it again as the answer.
        answer:
          event.status === "failed" && facts.error !== null
            ? null
            : event.answer,
        output: event.output,
        warnings: event.warnings,
        citations: event.citations ?? facts.citations,
      };
    default:
      return next;
  }
}
