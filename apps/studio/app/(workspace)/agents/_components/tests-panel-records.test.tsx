import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentTestsPanel } from "./tests-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const CASE_ID = "ats_01900000-0000-7000-8000-000000000001";
const STAMP = "2026-01-15T10:30:00.000Z";

const stored = {
  id: CASE_ID,
  agentID: AGENT_ID,
  name: "ticket",
  task: "Open a ticket",
  assertions: [{ type: "effect_confirmed", tool: "create" }],
  dataset: { fixtures: [{ tool: "create", outcome: "error" }] },
  createdAt: STAMP,
  updatedAt: STAMP,
};

const run = {
  id: "atr_01900000-0000-7000-8000-000000000001",
  caseID: CASE_ID,
  candidate: { agent: { draft: true }, overrides: [] },
  model: "scripted",
  status: "failed",
  caseRevision: 3,
  fixtureRevision: { revision: 2, hash: "abc" },
  unmatched: ["tool: lookup"],
  results: [
    {
      index: 0,
      passed: false,
      expected: '{"confirmed":"at least 1"}',
      actual: '{"confirmed":0,"writes":["failed"]}',
    },
  ],
  createdAt: STAMP,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("offers the dataset, script and approvals, and shows what a failed assertion recorded", async () => {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.endsWith("/tests/run")
      ? run
      : url.endsWith("/tests")
        ? [stored]
        : [];
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  });
  render(<AgentTestsPanel agentID={AGENT_ID} />);

  fireEvent.click(await screen.findByRole("button", { name: "Run" }));
  await waitFor(() =>
    expect(screen.getByText(/"writes":\["failed"\]/)).toBeDefined(),
  );
  expect(screen.getByText(/tool: lookup/)).toBeDefined();
  expect(screen.getByText("Case revision 3, dataset revision 2")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(
    (screen.getByLabelText("Dataset (JSON)") as HTMLTextAreaElement).value,
  ).toContain('"create"');
  expect(screen.getByLabelText("Scripted replies (JSON)")).toBeDefined();
  expect(screen.getByLabelText("Approval script (JSON)")).toBeDefined();
});
