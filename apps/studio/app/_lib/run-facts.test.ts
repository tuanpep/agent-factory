import type { Event } from "@xone/contracts/event";
import { Run } from "@xone/contracts/run";
import { RUNS } from "@xone/ui/testing/runs";
import { describe, expect, it } from "vitest";

import { applyRunEvent, runFacts } from "./run-facts";

const stored = Run.Info.parse(RUNS.deniedTicket.run);
const running = Run.Info.parse({
  ...stored,
  status: "running",
  answer: null,
  finishedAt: null,
  output: undefined,
});
const events = RUNS.deniedTicket.events as Event.Info[];
const asked = events.findIndex((event) => event.type === "permission.asked");

describe("run facts", () => {
  it("says what a running run waits for, after a reload too", () => {
    const facts = runFacts(running, events.slice(0, asked + 1));
    expect(facts.waiting.map((item) => item.kind)).toEqual(["approval"]);
    expect(
      events.slice(asked + 1).reduce(applyRunEvent, facts).waiting,
    ).toEqual([]);
  });

  it("shows no wait for a stored finished run whose events have only partly arrived", () => {
    expect(runFacts(stored, events.slice(0, asked + 1)).waiting).toEqual([]);
  });

  it("implies no reason for a run stored without one", () => {
    expect(runFacts(stored, events).stopReason).toBeUndefined();
    expect(
      runFacts({ ...stored, stopReason: "completed" }, []).stopReason,
    ).toBe("completed");
  });
});
