import type { AgentTest } from "@xone/contracts/agent-test";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Run } from "@xone/contracts/run";
import { Score } from "@xone/contracts/score";
import type { Scoring } from "@xone/contracts/scoring";

export type TrendPoint = {
  version: number;
  /** Changelog for the version, or its version label when it has none. */
  label: string;
  count: number;
  average: number;
};

export type ScorerTrend = {
  scorerID: string;
  points: TrendPoint[];
};

const order = (a: Score.Info, b: Score.Info) =>
  a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** Average score per scorer and published agent version, versions ascending. */
export function buildTrends(
  scores: readonly Score.Info[],
  versions: readonly AgentSpec.VersionSummary[],
): ScorerTrend[] {
  const changelogs = new Map(
    versions.map((version) => [version.version, version.changelog]),
  );
  const byScorer = new Map<string, Map<number, Score.Info[]>>();
  for (const score of scores.toSorted(order)) {
    const byVersion =
      byScorer.get(score.scorerID) ?? new Map<number, Score.Info[]>();
    byVersion.set(score.agentVersion, [
      ...(byVersion.get(score.agentVersion) ?? []),
      score,
    ]);
    byScorer.set(score.scorerID, byVersion);
  }
  return [...byScorer.entries()]
    .map(([scorerID, byVersion]) => ({
      scorerID,
      points: [...byVersion.entries()]
        .toSorted(([a], [b]) => a - b)
        .map(([version, entries]) => {
          const changelog = changelogs.get(version)?.trim();
          return {
            version,
            label: changelog ? `v${version} · ${changelog}` : `v${version}`,
            count: entries.length,
            average:
              entries.reduce((sum, score) => sum + score.value, 0) /
              entries.length,
          };
        }),
    }))
    .toSorted((a, b) => a.scorerID.localeCompare(b.scorerID));
}

export type Agreement = {
  scorerID: string;
  /** Labels on this scorer's scores; two people labelling one run count twice. */
  labelled: number;
  agreed: number;
  /** The scorer passed what a person failed. */
  falsePass: number;
  /** The scorer failed what a person passed. */
  falseFail: number;
};

/** How often each scorer's pass or fail matches what people say, for scorers with at least one label. */
export function buildAgreement(
  scores: readonly Score.Info[],
  labels: readonly Score.Label[],
): Agreement[] {
  const byID = new Map<string, Score.Info>(
    scores.map((score) => [score.id, score]),
  );
  const rows = new Map<string, Agreement>();
  for (const label of labels) {
    const score = byID.get(label.scoreID);
    if (!score) continue;
    const passed = score.value >= Score.PASS_VALUE;
    const expected = label.verdict === "pass";
    const row = rows.get(score.scorerID) ?? {
      scorerID: score.scorerID,
      labelled: 0,
      agreed: 0,
      falsePass: 0,
      falseFail: 0,
    };
    rows.set(score.scorerID, {
      ...row,
      labelled: row.labelled + 1,
      agreed: row.agreed + (passed === expected ? 1 : 0),
      falsePass: row.falsePass + (passed && !expected ? 1 : 0),
      falseFail: row.falseFail + (!passed && expected ? 1 : 0),
    });
  }
  return [...rows.values()].toSorted((a, b) =>
    a.scorerID.localeCompare(b.scorerID),
  );
}

/** Newest scores first, capped for the detail list. */
export function recentScores(
  scores: readonly Score.Info[],
  limit = 20,
): Score.Info[] {
  return scores
    .toSorted(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    )
    .slice(0, limit);
}

/** Maps a configured scorer check to the test case assertion it can copy. Judges have no deterministic assertion. */
export function assertionForCheck(
  check: Scoring.Check,
): AgentTest.Assertion | null {
  switch (check.type) {
    case "answer_contains":
      return { type: "answer_contains", text: check.text };
    case "answer_not_contains":
      return { type: "answer_not_contains", text: check.text };
    case "tool_called":
      return { type: "tool_called", tool: check.tool };
    case "tool_not_called":
      return { type: "tool_not_called", tool: check.tool };
    case "permission_asked":
      return check.tool
        ? { type: "permission_asked", tool: check.tool }
        : { type: "permission_asked" };
    case "finished_ok":
    case "output_valid":
      return { type: "finished_ok" };
    case "judge":
      return null;
  }
}

/** The failing check behind a score as an assertion, or null when the score passed or cannot become one. */
export function assertionForScore(
  score: Score.Info,
  scorers: readonly Scoring.Scorer[],
): AgentTest.Assertion | null {
  if (score.value >= 1) return null;
  const scorer = scorers.find((candidate) => candidate.id === score.scorerID);
  return scorer ? assertionForCheck(scorer.check) : null;
}

/** A test case name taken from the task, kept within the 120-character contract limit. */
export function testCaseName(task: string): string {
  const compact = task.replace(/\s+/g, " ").trim();
  if (!compact) return "Run";
  return compact.length <= 120 ? compact : `${compact.slice(0, 119)}…`;
}

/** Copies a run's task into a saved test case with the failing check as its assertion. */
export function testCaseInputForRun(
  run: Pick<Run.Info, "task">,
  assertion: AgentTest.Assertion,
): AgentTest.CaseInput {
  return {
    name: testCaseName(run.task),
    task: run.task.trim(),
    assertions: [assertion],
  };
}

/** Short display for a score in 0..1. */
export function formatScore(value: number): string {
  return Number(value.toFixed(2)).toString();
}
