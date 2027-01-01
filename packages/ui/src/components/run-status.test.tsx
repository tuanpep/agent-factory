import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../testing/render";
import { RunStatus } from "./run-status";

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
    ["completed", "criteria_unmet", "Finished: completion criteria not met"],
    [
      "completed",
      "criteria_unverified",
      "Finished: completion criteria not checked",
    ],
    ["completed", "output_limit", "Cut off: output limit reached"],
    ["failed", "output_limit", "Cut off: output limit reached"],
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
