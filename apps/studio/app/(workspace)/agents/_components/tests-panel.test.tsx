import { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentEditor, type AgentDetail } from "./agent-editor";
import { AgentTestsPanel } from "./tests-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const CASE_ID = "ats_01900000-0000-7000-8000-000000000001";
const RUN_ID = "atr_01900000-0000-7000-8000-000000000001";
const STAMP = "2026-01-15T10:30:00.000Z";

const nav = vi.hoisted(() => ({ search: "tab=tests" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function detail(): AgentDetail {
  return {
    spec: AgentSpec.Info.parse({
      id: AGENT_ID,
      name: "orders-agent",
      description: "Orders helper",
      category: "common",
    }),
    errors: [],
    revision: 1,
  };
}

const storedCase = {
  id: CASE_ID,
  agentID: AGENT_ID,
  name: "refund-ok",
  task: "Refund order 42",
  assertions: [
    { type: "finished_ok" },
    { type: "answer_contains", text: "refunded" },
  ],
  createdAt: STAMP,
  updatedAt: STAMP,
};

beforeEach(() => {
  clearClientCache();
  nav.search = "tab=tests";
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("lists cases, creates one, runs against draft and shows per-assertion results", async () => {
  let cases = [storedCase];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
        return json([
          {
            agentID: AGENT_ID,
            version: 1,
            hash: "a".repeat(64),
            changelog: null,
            author: "system",
            createdAt: STAMP,
          },
        ]);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests`) &&
        (!init || !init.method || init.method === "GET")
      ) {
        return json(cases);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests`) &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          task: string;
          assertions: typeof storedCase.assertions;
        };
        const created: (typeof cases)[number] = {
          id: "ats_01900000-0000-7000-8000-000000000099",
          agentID: AGENT_ID,
          name: body.name,
          task: body.task,
          assertions: body.assertions,
          createdAt: STAMP,
          updatedAt: STAMP,
        };
        cases = [...cases, created];
        return json(created, 201);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/tests/run`) &&
        init?.method === "POST"
      ) {
        return json({
          id: RUN_ID,
          caseID: CASE_ID,
          candidate: { agent: { draft: true }, overrides: [] },
          model: "scripted",
          status: "failed",
          repetition: {
            requested: 2,
            requiredPassRate: 0.5,
            passRate: 0.5,
            trials: [
              { status: "passed", results: [] },
              { status: "failed", results: [] },
            ],
            spread: {
              latencyMs: { min: 10, mean: 15, max: 20 },
              tokens: { min: 5, mean: 6, max: 7 },
            },
          },
          results: [
            { index: 0, passed: true },
            { index: 1, passed: false, message: "answer lacked refunded" },
          ],
          transcript: {
            ended: "user_stopped",
            turns: [{ user: "Refund order 42", answer: "Which order?" }],
          },
          createdAt: STAMP,
          finishedAt: STAMP,
        });
      }
      return json({ error: { code: "not_found", message: url } }, 404);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(
    <AgentEditor
      detail={detail()}
      items={[]}
      agents={[]}
      toolboxes={[]}
      providers={[]}
    />,
  );

  expect(await screen.findByText("refund-ok")).toBeInTheDocument();
  expect(screen.getByText("Refund order 42")).toBeInTheDocument();
  expect(screen.getByText(/finished ok/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  expect(
    await screen.findByText("Pass rate 50% (1 of 2 trials, 50% required)"),
  ).toBeTruthy();
  expect(screen.getByText("Latency (ms)")).toBeTruthy();
  expect(screen.getByText("Agent: Which order?")).toBeTruthy();
  expect(
    screen.getByText("The simulated user ended the conversation."),
  ).toBeTruthy();
  expect(
    await screen.findByText(/answer lacked refunded/i),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Failed").length).toBeGreaterThanOrEqual(1);

  fireEvent.click(screen.getByRole("button", { name: "Add test case" }));
  const form = screen.getByText("New test case").closest("div")!;
  fireEvent.click(within(form).getByRole("switch", { name: "All options" }));
  fireEvent.change(within(form).getByLabelText("Name"), {
    target: { value: "happy-path" },
  });
  fireEvent.change(within(form).getByLabelText("Task"), {
    target: { value: "Say hello" },
  });
  fireEvent.click(within(form).getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(screen.getByText("happy-path")).toBeInTheDocument(),
  );
});

it("saves a generated draft only after the author has opened it", async () => {
  const created: unknown[] = [];
  const draft = {
    name: "Refund window",
    task: "How long to return an item?",
    assertions: [{ type: "finished_ok" }],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/versions")) return json([]);
      if (url.endsWith("/tests/generate"))
        return json({ drafts: [draft], documents: ["returns.md"] });
      if (url.endsWith("/tests") && init?.method === "POST") {
        created.push(JSON.parse(String(init.body)));
        return json({ ...storedCase, ...draft }, 201);
      }
      return json([]);
    }),
  );
  render(<AgentTestsPanel agentID={AGENT_ID} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Generate drafts" }),
  );
  await screen.findByText("Draft, not saved");
  expect(screen.queryByRole("button", { name: "Save case" })).toBeNull();
  expect(created).toEqual([]);

  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  fireEvent.click(screen.getByRole("button", { name: "Save case" }));

  await waitFor(() => expect(created).toHaveLength(1));
  expect(created[0]).toMatchObject({ name: "Refund window", task: draft.task });
});
