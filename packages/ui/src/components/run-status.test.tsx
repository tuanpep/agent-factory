import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../testing/render";
import { RunStatus } from "./run-status";
import { toolIssue } from "./run-tool-issues";

const region = () => screen.getByRole("status").textContent;

describe("RunStatus", () => {
  it.each([
    ["budget_exceeded", "tokens", "Stopped: token limit reached"],
    ["budget_exceeded", "cost", "Stopped: cost limit reached"],
    ["budget_exceeded", "quota", "Stopped: spending quota reached"],
    ["max_steps", "steps", "Step limit reached"],
    ["aborted", "cancelled", "Stopped: cancelled"],
    ["interrupted", "process_ended", "Interrupted: the process ended"],
    ["completed", "completed", "Completed"],
    ["failed", "refusal", "The model refused to answer"],
    // Stored without a reason: only what the status says.
    ["budget_exceeded", undefined, "Stopped: budget exceeded"],
    ["aborted", undefined, "Stopped"],
  ] as const)("%s with reason %s reads %s", (status, stopReason, text) => {
    render(<RunStatus status={status} stopReason={stopReason} />);
    expect(region()).toBe(`Run status: ${text}`);
  });

  it("names what a running run waits for, and says nothing while it works", () => {
    const view = render(<RunStatus status="running" />);
    expect(region()).toBe("");
    view.unmount();
    render(<RunStatus status="running" waiting="approval" />);
    expect(region()).toBe("Run status: Waiting for approval");
  });
});

describe("toolIssue", () => {
  it("reads the structured outcome, and old events by their text", () => {
    const output = "Cancelled: the run was cancelled before this call ran.";
    expect(toolIssue({ output }, true)).toBe("notRun");
    expect(toolIssue({ output: "x", notRun: "stopped" }, true)).toBe("notRun");
    expect(
      toolIssue({ output: "x", notRun: "cancelled", declined: true }, true),
    ).toBe("notRun");
    expect(
      toolIssue(
        { output: "x", notRun: "rejected", approval: "rejected" },
        true,
      ),
    ).toBe("declined");
    expect(toolIssue({ output: "ok" }, true)).toBeNull();
  });
});
