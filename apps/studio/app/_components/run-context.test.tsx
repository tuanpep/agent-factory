import type { Event } from "@xone/contracts/event";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "@/test/render";
import { RunContext } from "./run-context";

const selected: Event.Info = {
  runID: "run_1",
  seq: 2,
  time: "2026-01-01T00:00:00.000Z",
  type: "context.selected",
  step: 1,
  windowTokens: 2000,
  entries: [
    {
      category: "task",
      source: "task",
      included: true,
      reason: "required",
      tokens: 30,
    },
    {
      category: "history",
      source: "turn:1",
      included: false,
      reason: "over_budget",
      tokens: 400,
    },
    {
      category: "knowledge",
      source: "unavailable",
      included: false,
      reason: "over_budget",
      tokens: 90,
      unavailable: true,
    },
  ],
};

describe("RunContext", () => {
  it("shows totals per category and why sources were left out", () => {
    render(<RunContext events={[selected]} />);

    expect(screen.getByText(/2 left out/)).toBeTruthy();
    expect(screen.getByRole("row", { name: "Task 30 0" })).toBeTruthy();
    expect(screen.getByRole("row", { name: "Earlier turns 0 400" })).toBeTruthy();
    expect(screen.getByText(/turn:1/)).toBeTruthy();
    expect(screen.getByText(/A source you cannot open/)).toBeTruthy();
  });

  it("shows nothing for a run without a recorded window", () => {
    render(<RunContext events={[]} />);

    expect(screen.queryByRole("table")).toBeNull();
  });
});
