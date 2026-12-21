// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  formatBytes,
  prettyJson,
  sessionAgentLabel,
  summarizeArguments,
} from "./format";

describe("prettyJson", () => {
  it("indents JSON and leaves other text alone", () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson("not json")).toBe("not json");
  });
});

describe("formatBytes", () => {
  it("picks the unit that fits", () => {
    expect([12, 1536, 5 * 1024 * 1024].map(formatBytes)).toEqual([
      "12 B",
      "1.5 KB",
      "5.0 MB",
    ]);
  });
});

describe("sessionAgentLabel", () => {
  const version = (value: number) => `v${value}`;

  it("shows the agent name and pinned version", () => {
    expect(
      sessionAgentLabel({ agent: "Assistant", agentVersion: 3 }, version),
    ).toBe("Assistant · v3");
  });

  it("shows only the agent name when the session predates version pinning", () => {
    expect(sessionAgentLabel({ agent: "Assistant" }, version)).toBe(
      "Assistant",
    );
  });
});

describe("summarizeArguments", () => {
  it("joins the argument values on one line", () => {
    expect(summarizeArguments('{"path":"report.md","append":true}')).toBe(
      "report.md · true",
    );
  });

  it("falls back to the raw text when it is not an object", () => {
    expect(summarizeArguments("[1,2]")).toBe("[1,2]");
    expect(summarizeArguments("{broken")).toBe("{broken");
  });
});
