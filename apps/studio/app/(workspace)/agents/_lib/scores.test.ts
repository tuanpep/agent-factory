import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Score } from "@xone/contracts/score";
import { expect, it } from "vitest";

import {
  assertionForCheck,
  assertionForScore,
  buildTrends,
  formatScore,
  recentScores,
  testCaseInputForRun,
  testCaseName,
} from "./scores";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-15T10:30:00.000Z";

function score(overrides: Partial<Score.Info> = {}): Score.Info {
  return {
    id: "scr_01900000-0000-7000-8000-000000000001",
    runID: "run_01900000-0000-7000-8000-000000000001",
    agentID: AGENT_ID,
    agentVersion: 1,
    scorerID: "contains",
    value: 1,
    reason: "Passed",
    source: "scorer",
    createdAt: STAMP,
    ...overrides,
  } as Score.Info;
}

function version(version: number, changelog: string | null) {
  return {
    agentID: AGENT_ID,
    version,
    hash: "a".repeat(64),
    changelog,
    author: "alice",
    createdAt: STAMP,
  } as AgentSpec.VersionSummary;
}

it("builds per-scorer averages by version with version and changelog labels", () => {
  const trends = buildTrends(
    [
      score({
        id: "scr_1",
        agentVersion: 1,
        value: 0,
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
      score({
        id: "scr_2",
        agentVersion: 2,
        value: 1,
        createdAt: "2026-01-02T00:00:00.000Z",
      }),
      score({
        id: "scr_3",
        agentVersion: 2,
        value: 0,
        createdAt: "2026-01-03T00:00:00.000Z",
      }),
      score({
        id: "scr_4",
        scorerID: "feedback",
        source: "user",
        agentVersion: 2,
        value: 1,
        createdAt: "2026-01-04T00:00:00.000Z",
      }),
    ],
    [version(1, "First"), version(2, null)],
  );
  expect(trends).toEqual([
    {
      scorerID: "contains",
      points: [
        { version: 1, label: "v1 · First", count: 1, average: 0 },
        { version: 2, label: "v2", count: 2, average: 0.5 },
      ],
    },
    {
      scorerID: "feedback",
      points: [{ version: 2, label: "v2", count: 1, average: 1 }],
    },
  ]);
  expect(
    recentScores(
      [
        score({ id: "scr_1", createdAt: "2026-01-01T00:00:00.000Z" }),
        score({ id: "scr_2", createdAt: "2026-01-03T00:00:00.000Z" }),
        score({ id: "scr_3", createdAt: "2026-01-02T00:00:00.000Z" }),
      ],
      2,
    ).map((entry) => entry.id),
  ).toEqual(["scr_2", "scr_3"]);
});

it("maps a configured failing check to an assertion and skips passing or judge scores", () => {
  expect(assertionForCheck({ type: "answer_contains", text: "Done" })).toEqual({
    type: "answer_contains",
    text: "Done",
  });
  expect(assertionForCheck({ type: "permission_asked" })).toEqual({
    type: "permission_asked",
  });
  expect(
    assertionForCheck({ type: "permission_asked", tool: "write_file" }),
  ).toEqual({
    type: "permission_asked",
    tool: "write_file",
  });
  expect(assertionForCheck({ type: "output_valid" })).toEqual({
    type: "finished_ok",
  });
  expect(assertionForCheck({ type: "judge", rubric: "Clear?" })).toBeNull();

  const scorers = [
    {
      id: "contains",
      check: { type: "answer_contains" as const, text: "Done" },
      sample: { rate: 1 },
    },
    {
      id: "judge",
      check: { type: "judge" as const, rubric: "Clear?" },
      sample: { rate: 1 },
    },
  ];
  expect(assertionForScore(score({ value: 0 }), scorers)).toEqual({
    type: "answer_contains",
    text: "Done",
  });
  expect(assertionForScore(score({ value: 1 }), scorers)).toBeNull();
  expect(
    assertionForScore(score({ scorerID: "judge", value: 0.4 }), scorers),
  ).toBeNull();
  expect(
    assertionForScore(score({ scorerID: "unknown", value: 0 }), scorers),
  ).toBeNull();
});

it("copies a run's task into a test case input with the assertion", () => {
  const longTask = `  ${"word ".repeat(40)}  `;
  expect(testCaseName(longTask)).toHaveLength(120);
  expect(testCaseName("  Say   done  ")).toBe("Say done");
  expect(testCaseName("   ")).toBe("Run");
  expect(
    testCaseInputForRun(
      { task: "Say done" },
      { type: "answer_contains", text: "Done" },
    ),
  ).toEqual({
    name: "Say done",
    task: "Say done",
    assertions: [{ type: "answer_contains", text: "Done" }],
  });
  expect(formatScore(0.5)).toBe("0.5");
  expect(formatScore(1)).toBe("1");
});
