import type { Autonomy } from "@xone/contracts/autonomy";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentAutonomyPanel } from "./agent-autonomy-panel";

const grant = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/app/_components/auth/auth-context", () => ({
  useAuth: () => ({ user: { id: "usr_admin", role: "admin" } }),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    autonomy: {
      grant,
      status: async (): Promise<Autonomy.Status> => ({
        agentID: "agt_1",
        enabled: true,
        state: "active",
        thresholds: {
          minApprovals: 2,
          minRuns: 2,
          maxReversals: 0,
          windowDays: 30,
        },
        probation: { runs: 2, reversals: 0, eligible: false },
        actions: [
          {
            tool: "orders_add",
            risk: "write",
            approved: 2,
            reversals: 0,
            blockers: [],
            grant: null,
          },
          {
            tool: "orders_drop",
            risk: "destructive",
            approved: 9,
            reversals: 0,
            blockers: ["destructive"],
            grant: null,
          },
        ],
        grants: [],
        reversals: [],
      }),
    },
  },
}));

it("offers only an eligible action and never a destructive one", async () => {
  render(<AgentAutonomyPanel agentID="agt_1" />);
  expect(await screen.findByText("Destructive: never")).toBeDefined();
  expect(
    screen.queryByRole("button", { name: /Let orders_drop/ }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Let orders_add run without asking",
    }),
  );
  await waitFor(() =>
    expect(grant).toHaveBeenCalledWith("agt_1", { tool: "orders_add" }),
  );
});
