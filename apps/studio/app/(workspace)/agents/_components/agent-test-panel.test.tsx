import { Client } from "@xone/contracts/client";
import { Run } from "@xone/contracts/run";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentTestPanel } from "./agent-test-panel";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    run: {
      create: (...args: unknown[]) => mocks.create(...args),
      events: async () => {},
      artifacts: async () => [],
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
  expect(screen.getByText("Completed")).toBeInTheDocument();
});

it("names the revision shown, and offers a reload without resubmitting when the draft changed", async () => {
  mocks.create.mockRejectedValue(
    new Client.Error(409, "expectedDraftRevision: changed", [
      { path: ["expectedDraftRevision"], message: "changed" },
    ]),
  );
  const onReload = vi.fn();
  render(
    <AgentTestPanel agentID={AGENT_ID} revision={3} onReload={onReload} />,
  );

  fireEvent.change(screen.getByLabelText("Task"), {
    target: { value: "Say hello" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  fireEvent.click(await screen.findByRole("button", { name: "Reload draft" }));

  expect(screen.getByText("The draft changed")).toBeInTheDocument();
  expect(onReload).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledWith({
    task: "Say hello",
    agentID: AGENT_ID,
    draft: true,
    expectedDraftRevision: 3,
  });
});
