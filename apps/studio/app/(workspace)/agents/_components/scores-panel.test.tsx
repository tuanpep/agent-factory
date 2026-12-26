import { AgentSpec } from "@xone/contracts/agent-spec";
import { Run } from "@xone/contracts/run";
import { Score } from "@xone/contracts/score";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { ScoresPanel } from "./scores-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const RUN_ID = "run_01900000-0000-7000-8000-000000000001";
const STAMP = "2026-01-15T10:30:00.000Z";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const spec = AgentSpec.Info.parse({
  id: AGENT_ID,
  name: "scored-agent",
  scoring: {
    scorers: [
      {
        id: "contains",
        check: { type: "answer_contains", text: "Done" },
        sample: { rate: 1 },
      },
    ],
  },
});

const failing = Score.Info.parse({
  id: "scr_01900000-0000-7000-8000-000000000001",
  runID: RUN_ID,
  agentID: AGENT_ID,
  agentVersion: 1,
  scorerID: "contains",
  value: 0,
  reason: "Answer did not contain 'Done'",
  source: "scorer",
  createdAt: "2026-01-01T00:00:00.000Z",
});

const passing = Score.Info.parse({
  ...failing,
  id: "scr_01900000-0000-7000-8000-000000000002",
  agentVersion: 2,
  value: 1,
  reason: "Answer contained 'Done'",
  createdAt: "2026-01-02T00:00:00.000Z",
});

const versions = [
  AgentSpec.VersionSummary.parse({
    agentID: AGENT_ID,
    version: 1,
    hash: "a".repeat(64),
    changelog: "Initial",
    author: "alice",
    createdAt: STAMP,
  }),
  AgentSpec.VersionSummary.parse({
    agentID: AGENT_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: null,
    author: "alice",
    createdAt: STAMP,
  }),
];

const run = Run.Info.parse({
  id: RUN_ID,
  task: "Say done",
  agentID: AGENT_ID,
  agent: "scored-agent",
  model: "scripted",
  parentRunID: null,
  sessionID: null,
  status: "completed",
  createdAt: STAMP,
  finishedAt: STAMP,
  answer: "Done",
  steps: 1,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
});

beforeEach(() => {
  clearClientCache();
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("shows score trends per scorer by version and labels, and copies a failing score into a test case", async () => {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith(`/api/agents/${AGENT_ID}/scores`)) {
        return json([failing, passing]);
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
        return json(versions);
      }
      if (url.endsWith(`/api/runs/${RUN_ID}`)) {
        return json(run);
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/tests`) && method === "POST") {
        const body = JSON.parse(String(init?.body));
        return json(
          {
            ...body,
            id: "ats_01900000-0000-7000-8000-000000000003",
            agentID: AGENT_ID,
            createdAt: STAMP,
            updatedAt: STAMP,
          },
          201,
        );
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/score-labels`)) return json([]);
      throw new Error(`Unexpected fetch ${method} ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<ScoresPanel agentID={AGENT_ID} spec={spec} />);

  expect(
    await screen.findByRole("heading", { name: "contains" }),
  ).toBeInTheDocument();
  expect(screen.getByText("v1 · Initial")).toBeInTheDocument();
  expect(screen.getByText("v2")).toBeInTheDocument();
  expect(screen.getByText("0 · 1 run")).toBeInTheDocument();
  expect(screen.getByText("1 · 1 run")).toBeInTheDocument();

  const recent = screen.getByRole("region", { name: "Recent scores" });
  expect(
    within(recent).getByText("Answer did not contain 'Done'"),
  ).toBeInTheDocument();
  fireEvent.click(
    within(recent).getByRole("button", { name: "Add as test case" }),
  );

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/agents/${AGENT_ID}/tests`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          name: "Say done",
          task: "Say done",
          assertions: [{ type: "answer_contains", text: "Done" }],
        }),
      }),
    ),
  );
  expect(
    await screen.findByRole("button", { name: "Added" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Copied the task and failing check into a test case."),
  ).toBeInTheDocument();
});

it("hides the add action for read-only viewers", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/scores`)) {
      return json([failing]);
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
      return json(versions);
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<ScoresPanel agentID={AGENT_ID} spec={spec} readOnly />);
  expect(
    await screen.findByRole("heading", { name: "contains" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add as test case" })).toBeNull();
});

it("reports sampled evaluation counts and coverage by release", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/scores`)) return json([]);
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) return json(versions);
    if (url.endsWith(`/api/agents/${AGENT_ID}/evaluations`)) {
      return json([
        {
          release: { version: 2 },
          policyID: "quality",
          rubricRevision: "abcdef0123456789",
          eligible: 8,
          selected: 4,
          scored: 2,
          failed: 1,
          unavailable: 2,
          pending: 0,
          reasons: { timeout: 1, unpriced: 1 },
          coverage: 0.25,
          cost: 0,
        },
      ]);
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<ScoresPanel agentID={AGENT_ID} spec={spec} />);
  const sampled = await screen.findByRole("region", {
    name: "Sampled evaluation",
  });
  expect(
    within(sampled).getByText("v2 · quality · rubric abcdef01"),
  ).toBeInTheDocument();
  expect(
    within(sampled).getByText(
      "Eligible 8 · Selected 4 · Scored 2 · Failed 1 · Unavailable 2 · Pending 0",
    ),
  ).toBeInTheDocument();
  expect(
    within(sampled).getByText("Coverage 25% of eligible runs"),
  ).toBeInTheDocument();
  expect(within(sampled).getByText("Timed out: 1")).toBeInTheDocument();
  expect(
    within(sampled).getByText("No configured price for the judge model: 1"),
  ).toBeInTheDocument();
});

it("labels a scorer's score and shows how often the scorer agrees with people", async () => {
  const saved: unknown[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/scores`))
        return json([failing, passing]);
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`))
        return json(versions);
      if (url.endsWith(`/api/agents/${AGENT_ID}/evaluations`)) return json([]);
      if (url.endsWith(`/api/agents/${AGENT_ID}/score-labels`))
        return json(saved);
      if (url.endsWith(`/scores/${passing.id}/label`)) {
        const label = {
          ...JSON.parse(String(init?.body)),
          scoreID: passing.id,
          runID: RUN_ID,
          agentID: AGENT_ID,
          scorerID: "contains",
          userID: "usr_1",
          updatedAt: STAMP,
        };
        saved.push(label);
        return json(label);
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<ScoresPanel agentID={AGENT_ID} spec={spec} />);
  const recent = await screen.findByRole("region", { name: "Recent scores" });
  fireEvent.click(
    within(recent).getAllByRole("button", { name: "Should fail" })[0]!,
  );

  const agreement = await screen.findByRole("region", {
    name: "Agreement with people",
  });
  expect(
    within(agreement).getByText("contains: 0% agreement · 0 of 1 labels"),
  ).toBeInTheDocument();
});
