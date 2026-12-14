// @vitest-environment node
import type { Event } from "@xone/contracts/event";
import { describe, expect, it } from "vitest";

import {
  applyEvent,
  fromInfo,
  pendingApprovals,
  toolState,
  type ToolItem,
} from "./run-state";

const time = "2026-12-14T00:00:00.000Z";
const runID = "run_1";
const base = { runID, time };
const request = {
  id: "per_1",
  runID,
  callID: "c1",
  tool: "write_file",
  resources: ["report.md"],
  arguments: "{}",
};
const start = fromInfo({
  id: runID,
  task: "task",
  agent: "assistant",
  model: "m",
  parentRunID: null,
  sessionID: null,
  status: "running",
  createdAt: time,
  finishedAt: null,
  answer: null,
  steps: 0,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 0, output: 0, total: 0 },
});

const asking: Event.Info[] = [
  {
    ...base,
    seq: 1,
    type: "run.started",
    task: "task",
    agent: "assistant",
    model: "m",
  },
  {
    ...base,
    seq: 2,
    type: "step.finished",
    step: 1,
    text: "I will write the report.",
    finishReason: "tool_calls",
    usage: null,
  },
  {
    ...base,
    seq: 3,
    type: "tool.called",
    step: 1,
    callID: "c1",
    tool: "write_file",
    arguments: "{}",
  },
  { ...base, seq: 4, type: "permission.asked", request },
];

const finishing: Event.Info[] = [
  {
    ...base,
    seq: 5,
    type: "permission.replied",
    requestID: "per_1",
    callID: "c1",
    reply: "reject",
    timedOut: true,
    message: "write notes.md instead",
  },
  {
    ...base,
    seq: 6,
    type: "tool.finished",
    step: 1,
    callID: "c1",
    tool: "write_file",
    output: "The user rejected this action.",
    isError: false,
    durationMs: 5,
  },
  {
    ...base,
    seq: 7,
    type: "run.finished",
    status: "completed",
    answer: "Not written.",
    steps: 2,
    toolCalls: 1,
    toolErrors: 0,
    usage: { input: 1, output: 1, total: 2 },
  },
];

describe("applyEvent", () => {
  it("builds a trace with plans, tool calls, permission and results", () => {
    const asked = asking.reduce(applyEvent, start);
    expect(asked.lastSeq).toBe(4);
    expect(asked.trace[1]).toMatchObject({
      kind: "tool",
      permission: { state: "pending", request },
    });

    const finished = finishing.reduce(applyEvent, asked);
    expect(finished.trace[1]).toMatchObject({
      permission: {
        state: "reject",
        timedOut: true,
        message: "write notes.md instead",
      },
      output: "The user rejected this action.",
    });
    expect(finished).toMatchObject({
      status: "completed",
      answer: "Not written.",
    });
  });

  it("folds retries and loop detections into the trace, and the looped status", () => {
    const folded = [
      {
        ...base,
        seq: 1,
        type: "model.retried",
        step: 1,
        attempt: 1,
        delayMs: 500,
        reason: "rate_limit",
        message: "429",
      },
      {
        ...base,
        seq: 2,
        type: "loop.detected",
        step: 3,
        repeats: 3,
        action: "stopped",
      },
      {
        ...base,
        seq: 3,
        type: "run.finished",
        status: "looped",
        answer: null,
        steps: 3,
        toolCalls: 3,
        toolErrors: 0,
        usage: { input: 1, output: 1, total: 2 },
      },
    ] as Event.Info[];
    const run = folded.reduce(applyEvent, start);
    expect(run.trace).toEqual([
      {
        kind: "retried",
        step: 1,
        attempt: 1,
        delayMs: 500,
        reason: "rate_limit",
        message: "429",
      },
      { kind: "loop", step: 3, repeats: 3, action: "stopped" },
    ]);
    expect(run.status).toBe("looped");
  });

  it("ignores events it already folded in, so a reconnect replay is harmless", () => {
    const once = asking.reduce(applyEvent, start);
    expect(asking.reduce(applyEvent, once)).toBe(once);
  });
});

describe("new events", () => {
  const called = (callID: string, tool = "task"): Event.Info => ({
    ...base,
    seq: 1,
    type: "tool.called",
    step: 1,
    callID,
    tool,
    arguments: "{}",
  });
  const toolOf = (run: ReturnType<typeof fromInfo>) =>
    run.trace.find((entry): entry is ToolItem => entry.kind === "tool");

  it("puts a hook note on its tool call, or in the trace when no call matches", () => {
    const events = [
      called("c1"),
      {
        ...base,
        seq: 2,
        type: "hook.applied",
        step: 1,
        hook: "guard",
        action: "denied",
        callID: "c1",
        message: "no",
      },
      {
        ...base,
        seq: 3,
        type: "hook.applied",
        step: 1,
        hook: "stop",
        action: "continued",
      },
    ] as Event.Info[];
    const run = events.reduce(applyEvent, start);
    expect(toolOf(run)?.hooks).toEqual([
      { step: 1, hook: "guard", action: "denied", message: "no" },
    ]);
    expect(run.trace[1]).toEqual({
      kind: "hook",
      step: 1,
      hook: "stop",
      action: "continued",
    });
  });

  it("links a task call to its subagent run and its outcome", () => {
    const events = [
      called("c1"),
      {
        ...base,
        seq: 2,
        type: "subagent.started",
        step: 1,
        callID: "c1",
        childRunID: "run_2",
        agent: "researcher",
      },
    ] as Event.Info[];
    const started = events.reduce(applyEvent, start);
    expect(toolOf(started)?.subagent).toEqual({
      childRunID: "run_2",
      agent: "researcher",
    });

    const finished = applyEvent(started, {
      ...base,
      seq: 3,
      type: "subagent.finished",
      step: 1,
      callID: "c1",
      childRunID: "run_2",
      status: "completed",
      usage: { input: 1, output: 1, total: 2 },
    });
    expect(toolOf(finished)?.subagent).toEqual({
      childRunID: "run_2",
      agent: "researcher",
      status: "completed",
      usage: { input: 1, output: 1, total: 2 },
    });
  });

  it("records budget.exceeded and a typed output with the budget_exceeded status", () => {
    const events = [
      {
        ...base,
        seq: 1,
        type: "budget.exceeded",
        step: 2,
        limit: "tokens",
        used: 120,
        max: 100,
      },
      {
        ...base,
        seq: 2,
        type: "run.finished",
        status: "budget_exceeded",
        answer: "",
        output: { total: 5 },
        steps: 2,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 1, output: 1, total: 2 },
      },
    ] as Event.Info[];
    const run = events.reduce(applyEvent, start);
    expect(run.trace).toEqual([
      { kind: "budget", step: 2, limit: "tokens", used: 120, max: 100 },
    ]);
    expect(run).toMatchObject({
      status: "budget_exceeded",
      output: { total: 5 },
    });
  });

  it("builds live text from deltas and replaces it when the step finishes", () => {
    const delta = (step: number, text: string): Event.Ephemeral => ({
      runID,
      type: "text.delta",
      step,
      delta: text,
    });
    const typed = [delta(1, "Hel"), delta(1, "lo")].reduce(applyEvent, start);
    expect(typed.typing).toEqual({ step: 1, text: "Hello" });
    expect(typed.lastSeq).toBe(0);
    expect(applyEvent(typed, delta(2, "Next")).typing).toEqual({
      step: 2,
      text: "Next",
    });

    const finished = applyEvent(typed, {
      ...base,
      seq: 1,
      type: "step.finished",
      step: 1,
      text: "Hello",
      finishReason: "stop",
      usage: null,
    });
    expect(finished.typing).toBeNull();
    expect(finished.lastSeq).toBe(1);
  });

  it("shows the latest progress on a tool call without moving lastSeq", () => {
    const progress = (message: string): Event.Ephemeral => ({
      runID,
      type: "tool.progress",
      step: 1,
      callID: "c1",
      message,
    });
    const run = [called("c1"), progress("a"), progress("b")].reduce(
      applyEvent,
      start,
    );
    expect(toolOf(run)?.progress).toBe("b");
    expect(run.lastSeq).toBe(1);
  });
});

describe("toolState", () => {
  const tool = (run: ReturnType<typeof fromInfo>) => {
    const item = run.trace.find(
      (entry): entry is ToolItem => entry.kind === "tool",
    );
    if (!item) throw new Error("The run has no tool call.");
    return item;
  };

  it("follows a call from running to waiting to rejected", () => {
    const called = asking.slice(0, 3).reduce(applyEvent, start);
    expect(toolState(tool(called))).toBe("running");

    const asked = asking.reduce(applyEvent, called);
    expect(toolState(tool(asked))).toBe("waiting");
    expect(pendingApprovals(asked)).toBe(1);

    const finished = finishing.reduce(applyEvent, asked);
    expect(toolState(tool(finished))).toBe("rejected");
    expect(pendingApprovals(finished)).toBe(0);
  });
});
