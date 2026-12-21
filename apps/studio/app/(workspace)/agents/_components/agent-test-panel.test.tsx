import { Run } from "@xone/contracts/run";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentTestPanel } from "./agent-test-panel";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    run: {
      create: (...args: unknown[]) => mocks.create(...args),
      get: (...args: unknown[]) => mocks.get(...args),
    },
  },
}));

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-01T00:00:00.000Z";

const finishedRun = Run.Info.parse({
  id: "run_01900000-0000-7000-8000-000000000005",
  task: "Say hello",
  agentID: AGENT_ID,
  agent: "orders-agent",
  model: "gpt-4.1",
  parentRunID: null,
  sessionID: null,
  status: "completed",
  createdAt: STAMP,
  finishedAt: STAMP,
  answer: "Draft answer.",
  steps: 1,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 0, output: 0, total: 0 },
});

beforeEach(() => {
  mocks.create.mockReset();
  mocks.get.mockReset();
});

it("runs the saved draft and shows its answer", async () => {
  mocks.create.mockResolvedValue(finishedRun);
  render(<AgentTestPanel agentID={AGENT_ID} />);

  fireEvent.change(screen.getByLabelText("Task"), {
    target: { value: "  Say hello  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      task: "Say hello",
      agentID: AGENT_ID,
      draft: true,
    }),
  );
  expect(await screen.findByText("Draft answer.")).toBeInTheDocument();
  expect(screen.getByText("Status: completed")).toBeInTheDocument();
});
