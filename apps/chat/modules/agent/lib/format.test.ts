// @vitest-environment node
import { describe, expect, it } from "vitest";

import { formatBytes, sessionAgentLabel } from "./format";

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
