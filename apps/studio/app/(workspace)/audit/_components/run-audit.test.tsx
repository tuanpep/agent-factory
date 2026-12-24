import { RunAudit } from "@xone/contracts/run-audit";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "@/test/render";
import { RunAuditView } from "./run-audit";
import { RunAuditPanel } from "./run-audit-panel";

const STAMP = "2026-01-01T00:00:00.000Z";
const USAGE = { input: 10, output: 5, total: 15, cached: 0, cost: 0 };

function node(overrides: Partial<RunAudit.Node> = {}): RunAudit.Node {
  return {
    runID: "run_parent",
    parentRunID: null,
    sessionID: null,
    agentID: "agent_reviewer",
    agent: "expense-reviewer",
    initiator: { userID: "usr_one", name: "Requester" },
    origin: { kind: "api" },
    input: { taskCharacters: 28, fields: ["employee"], hiddenFields: 1 },
    release: { target: { kind: "version", version: 2, hash: "abc" } },
    requestedModel: "large",
    models: ["small"],
    dependencies: [],
    status: "completed",
    phase: "terminal",
    stopReason: "completed",
    outcome: { answered: true, structuredResult: false, warnings: [] },
    startedAt: STAMP,
    finishedAt: STAMP,
    latencyMs: 0,
    stepCount: 1,
    steps: [],
    actions: [],
    approvals: [],
    effects: [],
    resources: [],
    notes: [],
    events: [],
    usage: { total: USAGE, own: USAGE, tokens: "recorded", cost: "unpriced" },
    quality: { scores: [], evaluations: [] },
    children: [],
    ...overrides,
  };
}

const child = node({
  runID: "run_child",
  parentRunID: "run_parent",
  agent: "limit-reader",
  usage: {
    total: { ...USAGE, total: 0 },
    own: { ...USAGE, total: 0 },
    tokens: "missing",
    cost: "missing",
  },
});

const parent = node({
  actions: [
    {
      step: 1,
      callID: "call_1",
      tool: "create_ticket",
      resources: [],
      approval: "rejected",
      state: "rejected",
    },
    {
      step: 2,
      callID: "call_2",
      tool: "create_ticket",
      resources: [],
      approval: "allowed",
      state: "unknown",
    },
  ],
  children: [child],
});

describe("run audit view", () => {
  it("shows parent and delegated runs, refused and uncertain writes, and no score as no pass", () => {
    render(<RunAuditView node={RunAudit.Node.parse(parent)} />);

    expect(screen.getByText("Delegated run: limit-reader")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open run" })).toHaveAttribute(
      "href",
      "/audit/runs?run=run_child",
    );
    expect(screen.getByText("Refused")).toBeVisible();
    expect(screen.getByText("Outcome unknown")).toBeVisible();
    expect(screen.getAllByText("Unknown: no price applied")).toHaveLength(1);
    // The delegated run reported nothing, which is not zero.
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(1);
    expect(screen.getAllByText(/An unscored run has not passed/)).toHaveLength(
      2,
    );
    expect(screen.queryByText("passed")).toBeNull();
    expect(screen.getAllByText(/1 field name hidden/).length).toBeGreaterThan(
      0,
    );
  });
});

describe("run audit attempts", () => {
  it("lists failed model calls and says which reported no usage", () => {
    render(
      <RunAuditView
        node={RunAudit.Node.parse(
          node({
            usage: {
              total: USAGE,
              own: USAGE,
              tokens: "partial",
              cost: "partial",
              unreportedAttempts: 1,
            },
            attempts: [
              {
                step: 1,
                time: STAMP,
                model: "model-main",
                reason: "provider",
                billing: "unknown",
              },
            ],
          }),
        )}
      />,
    );

    expect(
      screen.getByText(/1 failed model call reported no usage/),
    ).toBeVisible();
    expect(screen.getByText("model-main")).toBeVisible();
    expect(screen.getByText("Unknown: no usage reported")).toBeVisible();
  });
});

describe("run audit panel", () => {
  it("drops what it showed once an export is refused", async () => {
    let allowed = true;
    const refuse = () => Promise.reject(new Error("No run with that ID"));
    const read = () =>
      allowed ? Promise.resolve({ generatedAt: STAMP, run: parent }) : refuse();
    const source = {
      audit: read,
      auditExport: read,
      writes: async () => [],
      review: refuse,
    };
    render(
      <RunAuditPanel
        runID="run_parent"
        agentID="agent_reviewer"
        agent="expense-reviewer"
        source={source}
      />,
    );
    await screen.findByText("Delegated run: limit-reader");

    allowed = false;
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));

    await waitFor(() =>
      expect(screen.queryByText("Delegated run: limit-reader")).toBeNull(),
    );
    expect(
      within(screen.getAllByRole("alert")[0]!).getByText(/No run with that ID/),
    ).toBeVisible();
  });
});
