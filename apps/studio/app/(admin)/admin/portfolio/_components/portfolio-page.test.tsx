import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { PortfolioPage } from "./portfolio-page";

vi.mock("@/app/_lib/client", () => ({
  client: {
    portfolio: {
      get: async () => ({
        since: "2027-01-01T00:00:00.000Z",
        testCost: 2,
        truncated: false,
        rows: [
          {
            agentID: "agt_1",
            name: "Orders",
            scope: "company",
            state: "active",
            ownerID: null,
            adoption: { people: 3, runs: 7 },
            quality: { completed: 6, thumbsUp: 2, thumbsDown: 1, reversals: 0 },
            value: { cost: 1.5, actions: 4, costPerCompletedRun: 0.25 },
          },
        ],
      }),
    },
  },
}));

it("lists each shared agent with its adoption, quality and cost", async () => {
  render(<PortfolioPage />);
  expect(await screen.findByRole("link", { name: "Orders" })).toBeDefined();
  expect(screen.getByText("2 up, 1 down")).toBeDefined();
  expect(screen.getByText("Spent on tests: $2.00")).toBeDefined();
});
