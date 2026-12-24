import type { Run } from "@xone/contracts/run";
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
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
    expect(screen.getByText("Unknown: nothing was recorded")).toBeVisible();
    expect(screen.getAllByText(/An unscored run has not passed/)).toHaveLength(
      2,
    );
    expect(screen.queryByText("passed")).toBeNull();
    // Parent and child each keep theirs behind their own collapsed details.
    expect(screen.getAllByText(/1 field name hidden/)).toHaveLength(2);
  });
});

const failedRun = node({
  status: "failed",
  stopReason: "error",
  sessionID: "ses_one",
  outcome: { answered: false, structuredResult: false, warnings: [] },
  dependencies: [{ kind: "prompt", id: "prm_one", hash: "a".repeat(64) }],
  attempts: [
    {
      step: 2,
      time: STAMP,
      model: "model-main",
      reason: "provider",
      billing: "unknown",
    },
  ],
});

function follows(earlier: HTMLElement, later: HTMLElement) {
  return Boolean(
    earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe("run audit order", () => {
  it("shows outcome, review, timeline, cost and then technical details", () => {
    render(
      <RunAuditView
        node={RunAudit.Node.parse(failedRun)}
        review={() => <p>Unconfirmed write</p>}
      />,
    );

    const order = [
      screen.getByRole("group", { name: "Outcome" }),
      screen.getByText("Unconfirmed write"),
      screen.getByRole("heading", { name: "What happened" }),
      screen.getByRole("heading", { name: "Cost, tokens and duration" }),
      screen.getByRole("button", { name: "Technical details" }),
    ];
    order.slice(1).forEach((item, index) => {
      expect(follows(order[index]!, item)).toBe(true);
    });
    expect(screen.getByText("Unconfirmed write")).toBeVisible();
  });

  it("finishes a run's own trace before the runs it delegated", () => {
    render(<RunAuditView node={RunAudit.Node.parse(parent)} />);

    expect(
      follows(
        screen.getAllByText("No events recorded.")[0]!,
        screen.getByText("Delegated run: limit-reader"),
      ),
    ).toBe(true);
  });

  it("leads a failed run with what failed and states the status once", () => {
    render(<RunAuditView node={RunAudit.Node.parse(failedRun)} />);

    const outcome = screen.getByRole("group", { name: "Outcome" });
    const what = within(outcome).getByText(
      "Model call failed at step 2 (model-main): the provider returned an error.",
    );
    expect(
      follows(what, within(outcome).getByText("An error stopped the run.")),
    ).toBe(true);
    expect(screen.getAllByText("Failed")).toHaveLength(1);
  });

  it("says when the audit does not record what failed", () => {
    render(
      <RunAuditView
        node={RunAudit.Node.parse(node({ ...failedRun, attempts: undefined }))}
      />,
    );

    expect(
      screen.getByText(/The audit does not record which part failed/),
    ).toBeVisible();
  });

  it("names the recorded cause once, first", () => {
    const { rerender } = render(
      <RunAuditView
        node={RunAudit.Node.parse(
          node({
            ...failedRun,
            attempts: undefined,
            failure: { kind: "result", step: 2 },
          }),
        )}
      />,
    );
    const cause = "The model did not give a valid structured result.";
    expect(screen.getByText(cause)).toBeVisible();
    expect(screen.queryByText(/does not record which part failed/)).toBeNull();

    rerender(
      <RunAuditView
        node={RunAudit.Node.parse(
          node({
            ...failedRun,
            failure: { kind: "model", step: 2, reason: "provider" },
          }),
        )}
      />,
    );
    expect(screen.getAllByText(/the provider returned an error/)).toHaveLength(
      1,
    );
  });

  it("keeps identifiers and hashes collapsed until asked for", async () => {
    render(<RunAuditView node={RunAudit.Node.parse(failedRun)} />);

    for (const value of ["run_parent", "ses_one", "usr_one", "a".repeat(64)])
      expect(screen.getByText(value)).not.toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Technical details" }));

    await waitFor(() => expect(screen.getByText("run_parent")).toBeVisible());
    expect(screen.getByText("a".repeat(64))).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy run ID" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Copy hash of prm_one" }),
    ).toBeVisible();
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
  it("reads a failed run's message only when asked for, and hides it again", async () => {
    let reads = 0;
    const audit = async () => ({ generatedAt: STAMP, run: failedRun });
    const get = async () => {
      reads += 1;
      return { answer: "The run failed: quoted" } as Run.Info;
    };
    render(
      <RunAuditPanel
        runID="run_parent"
        agentID="agent_reviewer"
        agent="expense-reviewer"
        source={{
          audit,
          auditExport: audit,
          get,
          writes: async () => [],
          review: () => Promise.reject(new Error("unused")),
        }}
      />,
    );

    const show = await screen.findByRole("button", {
      name: "Show error message",
    });
    expect(reads).toBe(0);
    // The region is there before the text, so its arrival is announced.
    const region = document.getElementById(show.getAttribute("aria-controls")!);
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();
    fireEvent.click(show);
    // Disabling the button while it loads would drop the keyboard focus.
    expect(show).not.toBeDisabled();
    expect(await screen.findByText("The run failed: quoted")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Hide error message" }));
    expect(screen.queryByText("The run failed: quoted")).toBeNull();
  });

  it("drops what it showed once an export is refused", async () => {
    let allowed = true;
    const refuse = () => Promise.reject(new Error("No run with that ID"));
    const read = () =>
      allowed ? Promise.resolve({ generatedAt: STAMP, run: parent }) : refuse();
    const source = {
      audit: read,
      auditExport: read,
      get: refuse,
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
