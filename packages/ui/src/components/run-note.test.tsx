import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../testing/render";
import { RunNote } from "./run-note";

describe("RunNote for a completion check", () => {
  it("says what was missing and that a correction turn followed", () => {
    render(
      <RunNote
        item={{
          kind: "completion",
          attempt: 1,
          outcome: "unmet",
          next: "correct",
          missing: ["a citation"],
        }}
      />,
    );
    expect(
      screen.getByText(
        "Completion check 1 failed: a citation. One correction turn given, with writes disabled",
      ),
    ).toBeTruthy();
  });

  it("tells an unavailable judge apart from a failed check", () => {
    render(
      <RunNote
        item={{
          kind: "completion",
          attempt: 2,
          outcome: "unavailable",
          next: "publish",
          unavailable: "timeout",
        }}
      />,
    );
    expect(
      screen.getByText(
        "Completion check 2 could not be made: the judge timed out",
      ),
    ).toBeTruthy();
  });
});
