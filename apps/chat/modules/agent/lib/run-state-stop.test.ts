import type { Event } from "@xone/contracts/event";
import { Run } from "@xone/contracts/run";
import { RUNS } from "@xone/ui/testing/runs";
import { describe, expect, it } from "vitest";

import { RunTimeline } from "@xone/contracts/run-timeline";
import { fromInfo, type ToolItem } from "./run-state";

const applyEvent = RunTimeline.apply;
const toolState = RunTimeline.toolState;

const info = Run.Info.parse({
  ...RUNS.deniedTicket.run,
  status: "running",
  answer: null,
  finishedAt: null,
  output: undefined,
  citations: undefined,
});

const base = { runID: info.id, time: "2026-12-23T00:00:00.000Z" };
const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 };

const folded = (events: unknown[]) =>
  (events as Event.Streamed[]).reduce(applyEvent, fromInfo(info));

const delta = (step: number, text: string) => ({
  runID: info.id,
  type: "text.delta",
  step,
  delta: text,
});

describe("why a run stopped", () => {
  it("replaces live text with the recorded text and ignores a late delta", () => {
    const step = {
      ...base,
      seq: 1,
      type: "step.finished",
      step: 1,
      text: "The claim is rejected.",
      finishReason: "stop",
      usage: null,
    };
    // A reconnect lost the start of the deltas, and one arrives after the step.
    const run = folded([delta(1, "ejected."), step, delta(1, "ejected.")]);
    expect(run.typing).toEqual({ step: 1, text: "The claim is rejected." });
  });

  it("takes the reason from the terminal event or a stored snapshot, never from the status", () => {
    const finished = {
      ...base,
      seq: 1,
      type: "run.finished",
      status: "budget_exceeded",
      answer: "Stopped.",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage,
    };
    expect(folded([{ ...finished, stopReason: "cost" }]).stopReason).toBe(
      "cost",
    );
    expect(folded([finished]).stopReason).toBeUndefined();
    const stored = Run.Info.parse({
      ...RUNS.success.run,
      stopReason: "completed",
    });
    expect(fromInfo(stored).stopReason).toBe("completed");
    const older = { ...RUNS.success.run, stopReason: undefined };
    expect(fromInfo(Run.Info.parse(older)).stopReason).toBeUndefined();
  });

  it("shows a call cancelled while waiting as never run, not as declined", () => {
    const request = {
      id: "perm_1",
      runID: info.id,
      callID: "c",
      tool: "tickets_create_ticket",
      resources: [],
      arguments: "{}",
    };
    const run = folded([
      {
        ...base,
        seq: 1,
        type: "tool.called",
        step: 1,
        callID: "c",
        tool: "tickets_create_ticket",
        arguments: "{}",
      },
      { ...base, seq: 2, type: "permission.asked", request },
      {
        ...base,
        seq: 3,
        type: "permission.replied",
        requestID: "perm_1",
        callID: "c",
        reply: "reject",
        timedOut: false,
      },
      {
        ...base,
        seq: 4,
        type: "tool.finished",
        step: 1,
        callID: "c",
        tool: "tickets_create_ticket",
        output: "Cancelled: the run was cancelled before this call ran.",
        isError: false,
        durationMs: 0,
        approval: "none",
        notRun: "cancelled",
      },
    ]);
    const call = run.trace[0] as ToolItem;
    expect(call.permission).toBeNull();
    expect(toolState(call)).toBe("notRun");
  });

  it("folds a recorded run the same with repeated events", () => {
    const events = RUNS.deniedTicket.events as Event.Streamed[];
    const repeated = events.flatMap((event) => [event, event]);
    expect(folded(repeated)).toEqual(folded(events));
  });
});
