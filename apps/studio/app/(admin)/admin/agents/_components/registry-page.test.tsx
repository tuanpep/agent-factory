import type { AgentRegistry } from "@xone/contracts/agent-registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";

import { csv } from "../_lib/registry";
import { RegistryPage } from "./registry-page";

const mocks = vi.hoisted(() => ({ registry: vi.fn(), exposure: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: {
      registry: () => mocks.registry(),
      recordPeople: () => Promise.resolve([]),
      exposureRecord: (...args: unknown[]) => mocks.exposure(...args),
    },
  },
}));

const row = (index: number): AgentRegistry.Row => ({
  agentID: `agt_${index}`,
  name: `agent ${String(index).padStart(3, "0")}`,
  scope: "company",
  state: "active",
  ownerID: index === 7 ? null : "usr_a",
  ownerName: index === 7 ? undefined : "Ann",
  ownerDisabled: false,
  ownerConfirmedAt: "2027-01-01T00:00:00.000Z",
  tier: null,
  createdAt: "2027-01-01T00:00:00.000Z",
  lastUsedAt: null,
  spendMonth: 1.5,
  reviewDue: null,
  published: true,
  mcp: true,
  a2a: true,
  schedules: false,
  keys: false,
  channels: false,
  revision: 3,
});

beforeEach(() => {
  clearClientCache();
  mocks.registry.mockReset().mockResolvedValue({
    generatedAt: "2027-01-02T00:00:00.000Z",
    since: "2027-01-01T00:00:00.000Z",
    endpoints: { mcp: true, a2a: true },
    items: Array.from({ length: 300 }, (_, index) => row(index)),
  });
  mocks.exposure.mockReset().mockResolvedValue({});
});

afterEach(() => clearClientCache());

const body = () => screen.getByRole("table", { name: "Agents" });

it("pages several hundred agents, filters them and switches MCP off", async () => {
  render(<RegistryPage />);
  await screen.findByText("Showing 300 of 300 agents");
  expect(within(body()).getAllByRole("row")).toHaveLength(51);
  fireEvent.click(screen.getByRole("checkbox", { name: "No owner" }));
  expect(screen.getByText("Showing 1 of 300 agents")).toBeTruthy();
  expect(within(body()).getByText("agent 007")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "MCP for agent 007" }));
  await waitFor(() =>
    expect(mocks.exposure).toHaveBeenCalledWith("agt_7", {
      mcp: false,
      expectedRevision: 3,
    }),
  );
}, 30_000);

it("neutralizes formulas in the exported file", () => {
  const text = csv([{ ...row(1), name: '=HYPERLINK("x")' }]);
  expect(text.split("\n")[1]).toContain(`"'=HYPERLINK(""x"")"`);
});
