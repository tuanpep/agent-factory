// @vitest-environment node
import type { Connection } from "@xone/contracts/connection";
import type { Event } from "@xone/contracts/event";
import { describe, expect, it } from "vitest";

import { RunTimeline } from "@xone/contracts/run-timeline";
import { currentActivity, fromInfo, type ToolItem } from "./run-state";

const applyEvent = RunTimeline.apply;
const currentPlan = RunTimeline.currentPlan;
const pendingApprovals = RunTimeline.pendingApprovals;
const pendingConnections = RunTimeline.pendingConnections;
const questionExchanges = RunTimeline.questions;
const toolState = RunTimeline.toolState;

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
  agentID: "agt_assistant",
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
  usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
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
    usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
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
        type: "model.switched",
        step: 2,
        from: "primary",
        to: "backup",
        reason: "rate_limit",
      },
      {
        ...base,
        seq: 3,
        type: "loop.detected",
        step: 3,
        repeats: 3,
        action: "stopped",
      },
      {
        ...base,
        seq: 4,
        type: "run.finished",
        status: "looped",
        answer: null,
        steps: 3,
        toolCalls: 3,
        toolErrors: 0,
        usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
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
      {
        kind: "switched",
        step: 2,
        from: "primary",
        to: "backup",
        reason: "rate_limit",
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
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
    });
    expect(toolOf(finished)?.subagent).toEqual({
      childRunID: "run_2",
      agent: "researcher",
      status: "completed",
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
    });
  });

  it("keeps child links, results and permission replies separate when steps reuse a call ID", () => {
    const usage = { input: 1, output: 1, total: 2, cached: 0, cost: 0 };
    const events: Event.Info[] = [1, 2].flatMap((step): Event.Info[] => {
      const childRunID = `run_child_${step}`;
      const requestID = `per_${step}`;
      const seq = (step - 1) * 6;
      const outcome = step === 1 ? "completed" : "failed";
      return [
        {
          ...base,
          seq: seq + 1,
          type: "tool.called",
          step,
          callID: "c1",
          tool: "task",
          arguments: "{}",
        },
        {
          ...base,
          seq: seq + 2,
          type: "permission.asked",
          request: { ...request, id: requestID, tool: "task" },
        },
        {
          ...base,
          seq: seq + 3,
          type: "permission.replied",
          requestID,
          callID: "c1",
          reply: step === 1 ? "once" : "always",
          timedOut: false,
        },
        {
          ...base,
          seq: seq + 4,
          type: "subagent.started",
          step,
          callID: "c1",
          childRunID,
          agent: `writer_${step}`,
        },
        {
          ...base,
          seq: seq + 5,
          type: "subagent.finished",
          step,
          callID: "c1",
          childRunID,
          status: outcome,
          usage,
        },
        {
          ...base,
          seq: seq + 6,
          type: "tool.finished",
          step,
          callID: "c1",
          tool: "task",
          output: outcome,
          isError: step === 2,
          durationMs: 5,
        },
      ];
    });
    const run = events.reduce(applyEvent, start);
    expect(run.trace).toMatchObject([
      {
        step: 1,
        permission: { state: "once" },
        output: "completed",
        subagent: {
          childRunID: "run_child_1",
          agent: "writer_1",
          status: "completed",
        },
      },
      {
        step: 2,
        permission: { state: "always" },
        output: "failed",
        subagent: {
          childRunID: "run_child_2",
          agent: "writer_2",
          status: "failed",
        },
      },
    ]);
  });

  it("waits on a connect ask until it resolves and expires it when the run resumes or ends", () => {
    const connectionRequest: Connection.Request = {
      id: "con_req_1",
      runID,
      callID: "c1",
      tool: "write_file",
      toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
      toolbox: "Orders",
      authSchemeID: "orders_oauth",
      arguments: "{}",
    };
    const called = applyEvent(start, {
      ...base,
      seq: 1,
      type: "tool.called",
      step: 1,
      callID: "c1",
      tool: "write_file",
      arguments: "{}",
    });
    const asked = applyEvent(called, {
      ...base,
      seq: 2,
      type: "connection.required",
      request: connectionRequest,
    });
    const pending = toolOf(asked);
    if (!pending) throw new Error("The run has no tool call.");
    expect(pending.connection).toEqual({
      state: "pending",
      request: connectionRequest,
    });
    expect(toolState(pending)).toBe("waiting");
    expect(pendingConnections(asked)).toBe(1);
    expect(currentActivity(asked)).toEqual({ kind: "waiting" });

    const resolved = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "connection.resolved",
      requestID: connectionRequest.id,
      callID: "c1",
      outcome: "connected",
      connectionID: "con_00000000-0000-7000-8000-000000000001",
    });
    expect(pendingConnections(resolved)).toBe(0);
    expect(toolOf(resolved)?.connection).toEqual({
      state: "connected",
      request: connectionRequest,
      connectionID: "con_00000000-0000-7000-8000-000000000001",
    });

    const resumed = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "run.resumed",
      fromStep: 1,
      interruptedCalls: ["c1"],
    });
    expect(pendingConnections(resumed)).toBe(0);
    expect(toolOf(resumed)?.connection).toEqual({
      state: "unanswered",
      request: connectionRequest,
    });

    const interrupted = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "run.finished",
      status: "interrupted",
      answer: "The run was interrupted.",
      steps: 1,
      toolCalls: 1,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    });
    expect(pendingConnections(interrupted)).toBe(0);
    expect(toolOf(interrupted)?.connection).toEqual({
      state: "unanswered",
      request: connectionRequest,
    });
  });

  it("keeps a failed run's message in error instead of repeating it as the answer", () => {
    const events: Event.Info[] = [
      {
        ...base,
        seq: 1,
        type: "run.failed",
        message: "503 Service Unavailable",
      },
      {
        ...base,
        seq: 2,
        type: "run.finished",
        status: "failed",
        answer: "The run failed: 503 Service Unavailable",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      },
    ];
    const run = events.reduce(applyEvent, start);
    expect(run.status).toBe("failed");
    expect(run.error).toBe("503 Service Unavailable");
    expect(run.answer).toBeNull();
  });

  it("keeps the failure answer when the run failed before run.failed could be stored", () => {
    const run = applyEvent(start, {
      ...base,
      seq: 1,
      type: "run.finished",
      status: "failed",
      answer: "The run failed: connection lost",
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    });
    expect(run.error).toBeNull();
    expect(run.answer).toBe("The run failed: connection lost");
  });

  it("folds guardrail.tripped into the trace and keeps the blocked status", () => {
    const events: Event.Info[] = [
      {
        ...base,
        seq: 1,
        type: "guardrail.tripped",
        stage: "tool.input",
        guardrailID: "dlp",
        version: 2,
        action: "trip",
        reason: "secret detected",
        callID: "c1",
      },
      {
        ...base,
        seq: 2,
        type: "run.finished",
        status: "blocked",
        answer: "Blocked by guardrail: secret detected",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
      },
    ];
    const run = events.reduce(applyEvent, start);
    expect(run.trace).toEqual([
      {
        kind: "guard",
        stage: "tool.input",
        guardrailID: "dlp",
        version: 2,
        action: "trip",
        reason: "secret detected",
        callID: "c1",
      },
    ]);
    expect(run.status).toBe("blocked");
    expect(run.answer).toBe("Blocked by guardrail: secret detected");
  });

  it("records budget.exceeded with the budget_exceeded status", () => {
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
        steps: 2,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
      },
    ] as Event.Info[];
    const run = events.reduce(applyEvent, start);
    expect(run.trace).toEqual([
      { kind: "budget", step: 2, limit: "tokens", used: 120, max: 100 },
    ]);
    expect(run.status).toBe("budget_exceeded");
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
    expect(finished.typing).toEqual({ step: 1, text: "Hello" });
    expect(finished.lastSeq).toBe(1);
    expect(
      applyEvent(finished, {
        ...base,
        seq: 2,
        type: "run.finished",
        status: "completed",
        answer: "Hello",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      }),
    ).toMatchObject({ typing: null, answer: "Hello" });
    expect(
      applyEvent(typed, {
        ...base,
        seq: 1,
        type: "step.finished",
        step: 1,
        text: "Hello",
        finishReason: "tool_calls",
        usage: null,
      }),
    ).toMatchObject({ typing: null, trace: [{ kind: "thought" }] });
    expect(
      applyEvent(typed, {
        ...base,
        seq: 1,
        type: "model.retried",
        step: 1,
        attempt: 1,
        delayMs: 0,
        reason: "timeout",
        message: "",
      }).typing,
    ).toBeNull();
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

  it("leaves an imported approval unanswered and non-actionable when the run was interrupted", () => {
    const asked = asking.reduce(applyEvent, start);
    const finished = applyEvent(asked, {
      ...base,
      seq: 5,
      type: "run.finished",
      status: "interrupted",
      answer: "The run was interrupted.",
      steps: 1,
      toolCalls: 1,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    });

    expect(pendingApprovals(asked)).toBe(1);
    expect(pendingApprovals(finished)).toBe(0);
    expect(tool(finished).permission).toEqual({ state: "unanswered", request });
    expect(tool(finished).output).toBeUndefined();
    expect(toolState(tool(finished))).toBe("unknown");
  });

  it.each([false, true])(
    "marks calls without a result as interrupted (approved: %s)",
    (approved) => {
      const called = asking
        .slice(0, approved ? 4 : 3)
        .reduce(applyEvent, start);
      const running = approved
        ? applyEvent(called, {
            ...base,
            seq: 5,
            type: "permission.replied",
            requestID: request.id,
            callID: request.callID,
            reply: "once",
            timedOut: false,
          })
        : called;
      expect(toolState(tool(running))).toBe("running");

      const finished = applyEvent(running, {
        ...base,
        seq: running.lastSeq + 1,
        type: "run.finished",
        status: "interrupted",
        answer: "The run was interrupted.",
        steps: 1,
        toolCalls: 1,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      });
      expect(toolState(tool(finished))).toBe("unknown");
      expect(tool(finished).permission).toEqual(tool(running).permission);
      expect(tool(finished).output).toBeUndefined();
      expect(tool(finished).isError).toBeUndefined();
    },
  );

  it("expires an approval the dead process asked for when the run resumes", () => {
    const asked = asking.reduce(applyEvent, start);
    const resumed = [
      {
        ...base,
        seq: 5,
        type: "run.resumed",
        fromStep: 1,
        interruptedCalls: ["c1"],
      },
      {
        ...base,
        seq: 6,
        type: "tool.finished",
        step: 1,
        callID: "c1",
        tool: "write_file",
        output: "Interrupted",
        isError: true,
        durationMs: 0,
      },
    ] satisfies Event.Info[];
    const run = resumed.reduce(applyEvent, asked);
    expect(pendingApprovals(run)).toBe(0);
    expect(tool(run).permission).toEqual({ state: "reject", timedOut: true });
    expect(run.trace.at(-1)).toEqual({ kind: "resumed", step: 1 });
    expect(run.status).toBe("running");
  });
});

describe("currentActivity", () => {
  const at = (second: number) =>
    `2026-12-14T00:00:${String(second).padStart(2, "0")}.000Z`;
  const call = (seq: number, callID: string): Event.Info => ({
    runID,
    seq,
    time: at(seq),
    type: "tool.called",
    step: 1,
    callID,
    tool: "read_file",
    arguments: "{}",
  });
  const result = (seq: number, callID: string): Event.Info => ({
    runID,
    seq,
    time: at(seq),
    type: "tool.finished",
    step: 1,
    callID,
    tool: "read_file",
    output: "",
    isError: false,
    durationMs: 1,
  });

  it("follows a run from thinking to its end", () => {
    expect(currentActivity(start)).toEqual({ kind: "thinking" });
    const asked = asking.reduce(applyEvent, start);
    expect(currentActivity(asked)).toEqual({ kind: "waiting" });
    const replied = applyEvent(asked, finishing[0]);
    expect(currentActivity(replied)).toEqual({ kind: "thinking" });
    const typing = applyEvent(replied, {
      runID,
      type: "text.delta",
      step: 2,
      delta: "Not",
    });
    expect(currentActivity(typing)).toEqual({ kind: "responding" });
    const finished = finishing.slice(1).reduce(applyEvent, typing);
    expect(currentActivity(finished)).toBeNull();
  });

  it("reports a retry until the model answers", () => {
    const retried = applyEvent(start, {
      ...base,
      seq: 1,
      type: "model.retried",
      step: 1,
      attempt: 2,
      delayMs: 500,
      reason: "rate_limit",
      message: "Slow down",
    });
    expect(currentActivity(retried)).toEqual({ kind: "retrying", attempt: 2 });
    expect(currentActivity(applyEvent(retried, call(2, "a")))).toMatchObject({
      kind: "running",
    });
  });

  it("waits on child agents instead of running or thinking", () => {
    const delegate = (seq: number, callID: string): Event.Info[] => [
      { ...call(seq, callID), tool: "task" } as Event.Info,
      {
        runID,
        seq: seq + 1,
        time: at(seq + 1),
        type: "subagent.started",
        step: 1,
        callID,
        childRunID: `run_${callID}`,
        agent: callID,
      },
    ];
    const both = [...delegate(1, "a"), ...delegate(3, "b")].reduce(
      applyEvent,
      start,
    );
    expect(currentActivity(both)).toMatchObject({
      kind: "agents",
      calls: [{ callID: "a" }, { callID: "b" }],
    });
    // The first child ended, and its call still awaits the result.
    const one = applyEvent(both, {
      runID,
      seq: 5,
      time: at(5),
      type: "subagent.finished",
      step: 1,
      callID: "a",
      childRunID: "run_a",
      status: "completed",
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    });
    expect(currentActivity(one)).toMatchObject({
      kind: "agents",
      calls: [{ callID: "b" }],
    });
    // Another tool at work beside a child is still named as running tools.
    expect(currentActivity(applyEvent(both, call(5, "c")))).toMatchObject({
      kind: "running",
    });
  });

  it("times calls that run side by side as one activity", () => {
    const both = [call(1, "a"), call(2, "b")].reduce(applyEvent, start);
    expect(currentActivity(both)).toMatchObject({
      kind: "running",
      calls: [{ callID: "a" }, { callID: "b" }],
    });
    const one = applyEvent(both, result(3, "a"));
    expect(one.since).toBe(at(2));
    const none = applyEvent(one, result(4, "b"));
    expect(none.since).toBe(at(4));
    expect(currentActivity(none)).toEqual({ kind: "thinking" });
  });
});

describe("memory events", () => {
  it("folds saved and forgotten memories into the trace", () => {
    const remembered = applyEvent(start, {
      ...base,
      seq: 1,
      type: "memory.saved",
      id: "mem_00000000-0000-7000-8000-000000000001",
      namespace: "user:usr_alice/agent:agt_assistant",
      text: "Prefers window seats",
    });
    const forgotten = applyEvent(remembered, {
      ...base,
      seq: 2,
      type: "memory.forgotten",
      id: "mem_00000000-0000-7000-8000-000000000001",
      namespace: "user:usr_alice/agent:agt_assistant",
    });
    expect(forgotten.trace).toEqual([
      {
        kind: "memory",
        action: "saved",
        id: "mem_00000000-0000-7000-8000-000000000001",
        namespace: "user:usr_alice/agent:agt_assistant",
        text: "Prefers window seats",
      },
      {
        kind: "memory",
        action: "forgotten",
        id: "mem_00000000-0000-7000-8000-000000000001",
        namespace: "user:usr_alice/agent:agt_assistant",
      },
    ]);
  });

  it("folds an updated memory into the trace", () => {
    const updated = applyEvent(start, {
      ...base,
      seq: 1,
      type: "memory.updated",
      id: "mem_00000000-0000-7000-8000-000000000001",
      namespace: "user:usr_alice/agent:agt_assistant",
      text: "Prefers aisle seats",
      kind: "preference",
      status: "active",
      revision: 2,
    });
    expect(updated.trace).toEqual([
      {
        kind: "memory",
        action: "updated",
        id: "mem_00000000-0000-7000-8000-000000000001",
        namespace: "user:usr_alice/agent:agt_assistant",
        text: "Prefers aisle seats",
      },
    ]);
  });
});

describe("human input events", () => {
  const question = {
    id: "inp_00000000-0000-7000-8000-000000000001",
    runID,
    callID: "c1",
    question: "Which file?",
    choices: ["a.md", "b.md"],
  };

  it("folds an ask_user question and its answer into the tool call", () => {
    const called: Event.Info = {
      ...base,
      seq: 1,
      type: "tool.called",
      step: 1,
      callID: "c1",
      tool: "ask_user",
      arguments: JSON.stringify({ question: "Which file?" }),
    };
    const requested: Event.Info = {
      ...base,
      seq: 2,
      type: "input.requested",
      request: question,
    };
    const asked = [called, requested].reduce(applyEvent, start);
    const tool = asked.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(tool.input).toEqual({ state: "pending", request: question });
    expect(toolState(tool)).toBe("waiting");
    expect(pendingApprovals(asked)).toBe(1);

    const answered = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "input.replied",
      requestID: question.id,
      callID: "c1",
      answer: "a.md",
      timedOut: false,
    });
    const done = answered.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(done.input).toEqual({
      state: "answered",
      request: question,
      requestID: question.id,
      answer: "a.md",
      timedOut: false,
    });
    expect(pendingApprovals(answered)).toBe(0);
    expect(questionExchanges(answered)).toEqual([
      {
        item: done,
        request: question,
        state: "answered",
        answer: "a.md",
        timedOut: false,
      },
    ]);
  });

  it("marks a pending question unanswered when the run resumes or ends", () => {
    const events: Event.Info[] = [
      {
        ...base,
        seq: 1,
        type: "tool.called",
        step: 1,
        callID: "c1",
        tool: "ask_user",
        arguments: "{}",
      },
      { ...base, seq: 2, type: "input.requested", request: question },
    ];
    const asked = events.reduce(applyEvent, start);
    const resumed = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "run.resumed",
      fromStep: 1,
      interruptedCalls: ["c1"],
    });
    const tool = resumed.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(tool.input).toEqual({ state: "unanswered", request: question });
  });

  it("keeps an edited permission reply's original and edited arguments", () => {
    const events: Event.Info[] = [
      {
        ...base,
        seq: 1,
        type: "tool.called",
        step: 1,
        callID: "c1",
        tool: "write_file",
        arguments: JSON.stringify({ content: "old" }),
      },
      { ...base, seq: 2, type: "permission.asked", request },
    ];
    const asked = events.reduce(applyEvent, start);
    const replied = applyEvent(asked, {
      ...base,
      seq: 3,
      type: "permission.replied",
      requestID: "per_1",
      callID: "c1",
      reply: "once",
      timedOut: false,
      edit: {
        original: JSON.stringify({ content: "old" }),
        edited: JSON.stringify({ content: "new" }),
      },
    });
    const tool = replied.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(tool.permission).toEqual({
      state: "once",
      timedOut: false,
      edit: {
        original: JSON.stringify({ content: "old" }),
        edited: JSON.stringify({ content: "new" }),
      },
    });
  });

  it("keeps the unattended flag on automatic permission and question rejections", () => {
    const asked = asking.reduce(applyEvent, start);
    const replied = applyEvent(asked, {
      ...base,
      seq: 5,
      type: "permission.replied",
      requestID: "per_1",
      callID: "c1",
      reply: "reject",
      timedOut: false,
      unattended: true,
      message: "This run is unattended.",
    });
    const tool = replied.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(tool.permission).toEqual({
      state: "reject",
      timedOut: false,
      unattended: true,
      message: "This run is unattended.",
    });

    const question = {
      id: "inp_1",
      runID,
      callID: "c2",
      question: "Proceed?",
    };
    const calls: Event.Info[] = [
      {
        ...base,
        seq: 1,
        type: "tool.called",
        step: 1,
        callID: "c2",
        tool: "ask_user",
        arguments: "{}",
      },
      { ...base, seq: 2, type: "input.requested", request: question },
      {
        ...base,
        seq: 3,
        type: "input.replied",
        requestID: question.id,
        callID: "c2",
        answer: null,
        timedOut: false,
        unattended: true,
      },
    ];
    const answered = calls.reduce(applyEvent, start);
    const askedTool = answered.trace.find(
      (item): item is ToolItem => item.kind === "tool",
    )!;
    expect(askedTool.input).toEqual({
      state: "answered",
      request: question,
      requestID: question.id,
      answer: null,
      timedOut: false,
      unattended: true,
    });
  });
});

describe("currentPlan", () => {
  it("keeps a step's plan until the next step speaks", () => {
    const asked = asking.reduce(applyEvent, start);
    expect(currentPlan(asked)?.text).toBe("I will write the report.");
    const next = applyEvent(asked, {
      runID,
      type: "text.delta",
      step: 2,
      delta: "Done",
    });
    expect(currentPlan(next)).toBeUndefined();
    expect(currentPlan(finishing.reduce(applyEvent, asked))).toBeUndefined();
  });
});

describe("citations", () => {
  const citations = [
    {
      knowledgeBaseID: "knb_1",
      knowledgeBaseName: "Travel",
      documentID: "knd_1",
      documentName: "policy.txt",
      chunkIndex: 0,
      text: "Economy under six hours.",
    },
  ];

  it("folds sources from the finished event and stored run info", () => {
    const asked = asking.reduce(applyEvent, start);
    const finished = applyEvent(asked, {
      ...base,
      seq: 5,
      type: "run.finished",
      status: "completed",
      answer: "Economy is required.",
      citations,
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
    });
    expect(finished.citations).toEqual(citations);

    const stored = fromInfo({
      id: runID,
      task: "task",
      agentID: "agt_assistant",
      agent: "assistant",
      model: "m",
      parentRunID: null,
      sessionID: null,
      status: "completed",
      createdAt: time,
      finishedAt: time,
      answer: "Economy is required.",
      citations,
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
    });
    expect(stored.citations).toEqual(citations);
  });
});
