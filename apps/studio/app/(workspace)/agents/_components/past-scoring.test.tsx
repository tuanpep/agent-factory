import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentRuns } from "./agent-runs";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const RUN_ID = "run_01900000-0000-7000-8000-000000000001";

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => clearClientCache());
afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("scores the chosen runs with a cost limit and reports each result", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/scores/runs")) {
        sent.push(JSON.parse(String(init?.body)));
        return json({
          results: [{ runID: RUN_ID, status: "over_limit" }],
          cost: 0,
        });
      }
      return json({
        items: [
          {
            id: RUN_ID,
            sessionID: "ses_01900000-0000-7000-8000-000000000001",
            agentID: AGENT_ID,
            agent: "helper",
            model: "m",
            task: "Refund order 42",
            status: "completed",
            parentRunID: null,
            finishedAt: "2026-01-15T10:31:00.000Z",
            answer: "Done",
            steps: 1,
            toolCalls: 0,
            toolErrors: 0,
            createdAt: "2026-01-15T10:30:00.000Z",
            usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
          },
        ],
        nextCursor: null,
      });
    }),
  );
  render(
    <AgentRuns
      agentID={AGENT_ID}
      canScore
      scorers={[
        {
          id: "helpful",
          check: { type: "judge", rubric: "Helpful" },
          sample: { rate: 0 },
        },
      ]}
    />,
  );

  fireEvent.click(await screen.findByLabelText("Select run: Refund order 42"));
  fireEvent.click(
    screen.getByRole("button", { name: "Score selected runs (1)" }),
  );

  await waitFor(() =>
    expect(
      screen.getByText("Refund order 42: Not scored: cost limit"),
    ).toBeTruthy(),
  );
  expect(sent).toEqual([
    { scorerID: "helpful", runIDs: [RUN_ID], maxCost: 0.1 },
  ]);
});
