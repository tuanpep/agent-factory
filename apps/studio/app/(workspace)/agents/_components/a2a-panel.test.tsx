import { AgentSpec } from "@xone/contracts/agent-spec";
import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { invalidate } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { A2aPanel } from "./a2a-panel";

const mocks = vi.hoisted(() => ({ settings: vi.fn(), version: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: { get: () => mocks.settings() },
    agent: { version: (...args: unknown[]) => mocks.version(...args) },
  },
}));

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-15T10:30:00.000Z";

const spec = (changes: Record<string, unknown> = {}) =>
  AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "orders-agent",
    description: "Orders helper",
    category: "travel",
    createdAt: STAMP,
    updatedAt: STAMP,
    ...changes,
  });

beforeEach(() => {
  invalidate();
  mocks.settings
    .mockReset()
    .mockResolvedValue({ a2aServer: { enabled: true } });
  mocks.version.mockReset().mockResolvedValue({ spec: spec() });
});

it("shows the card address, an example without a key, and what works", async () => {
  render(<A2aPanel agentID={AGENT_ID} live={2} admin />);
  const base = `${window.location.origin}/api/a2a/${AGENT_ID}`;

  expect(await screen.findByText("Use from other agents")).toBeInTheDocument();
  expect(screen.getByTestId("a2a-card")).toHaveTextContent(
    `${base}/.well-known/agent-card.json`,
  );
  const example = screen.getByTestId("a2a-example").textContent ?? "";
  expect(example).toContain("export AGENT_KEY='<agent key>'");
  expect(example).toContain(`'${base}'`);
  expect(example).not.toContain("xak_");
  expect(screen.getByText(/The agent card needs it too/)).toBeInTheDocument();
  expect(
    screen.getByText(/An agent key can never approve/),
  ).toBeInTheDocument();
  expect(screen.getByText(/Push notifications: supported/)).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Create an agent key for the caller" }),
  ).toHaveAttribute("href", `/agents/${AGENT_ID}?tab=triggers#api-keys`);
  expect(
    screen.getByRole("link", { name: "A2A runs in Usage" }),
  ).toHaveAttribute("href", "/usage?origin=a2a");
  await vi.waitFor(() =>
    expect(mocks.version).toHaveBeenCalledWith(AGENT_ID, 2),
  );
  expect(
    screen.queryByText("Other agents cannot call this agent yet"),
  ).not.toBeInTheDocument();
});

it("asks to publish first when nothing is live", async () => {
  render(<A2aPanel agentID={AGENT_ID} admin />);
  expect(
    await screen.findByText("Publish this agent first"),
  ).toBeInTheDocument();
  expect(screen.queryByTestId("a2a-card")).not.toBeInTheDocument();
  expect(screen.queryByTestId("a2a-example")).not.toBeInTheDocument();
  expect(mocks.version).not.toHaveBeenCalled();
});

it("says what stops a call, and sends a non-admin to an administrator", async () => {
  mocks.settings.mockResolvedValue({ a2aServer: { enabled: false } });
  mocks.version.mockResolvedValue({
    spec: spec({
      description: "",
      io: {
        input: {
          schema: {
            type: "object",
            properties: { city: { type: "string" } },
          },
          files: { min: 1, accept: ["text/plain"] },
        },
      },
    }),
  });
  render(<A2aPanel agentID={AGENT_ID} live={1} admin={false} />);

  expect(await screen.findByText(/^A2A is turned off/)).toBeInTheDocument();
  expect(await screen.findByText(/has no description/)).toBeInTheDocument();
  expect(screen.getByText(/requires input fields/)).toBeInTheDocument();
  expect(screen.getByText(/requires files/)).toBeInTheDocument();
  expect(
    screen.getByText("Ask an administrator for an agent key."),
  ).toBeInTheDocument();
});
