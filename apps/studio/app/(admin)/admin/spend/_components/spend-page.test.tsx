import type { Spend } from "@xone/contracts/spend";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SpendPage } from "./spend-page";

const mocks = vi.hoisted(() => ({
  report: vi.fn(),
  settings: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    spend: { get: () => mocks.report() },
    settings: {
      get: () => mocks.settings(),
      update: (...args: unknown[]) => mocks.update(...args),
    },
  },
}));

const row = (input: Partial<Spend.Row>): Spend.Row => ({
  scope: "agent",
  limit: {},
  spent: { day: 0, month: 0 },
  remaining: {},
  status: "ok",
  ...input,
});

const report: Spend.Report = {
  since: {
    day: "2027-01-02T00:00:00.000Z",
    month: "2027-01-01T00:00:00.000Z",
  },
  warnPercent: 80,
  company: row({
    scope: "company",
    limit: { monthly: 100 },
    spent: { day: 5, month: 90 },
    remaining: { month: 10 },
    status: "warning",
  }),
  teams: [
    row({
      scope: "team",
      id: "tem_a",
      name: "Support",
      spent: { day: 1, month: 60 },
    }),
    row({ scope: "team", spent: { day: 4, month: 30 } }),
  ],
  users: [],
  agents: [row({ id: "agt_a", name: "writer", spent: { day: 3, month: 40 } })],
  unowned: { day: 0, month: 0 },
  people: [],
  agentNames: [{ id: "agt_a", name: "writer" }],
  generatedAt: "2027-01-02T00:00:00.000Z",
};

beforeEach(() => {
  clearClientCache();
  mocks.report.mockReset().mockResolvedValue(report);
  mocks.settings.mockReset().mockResolvedValue({
    quotas: { user: {}, agent: { daily: 2 }, company: { monthly: 100 } },
    revision: 4,
  });
  mocks.update.mockReset().mockResolvedValue({});
});

afterEach(() => clearClientCache());

it("shows limit, spent, what is left and usage by team", async () => {
  render(<SpendPage />);
  const company = within(
    await screen.findByRole("table", { name: "The company" }),
  );
  expect(company.getByText("$100.00 a month")).toBeTruthy();
  expect(company.getByText("$90.00")).toBeTruthy();
  expect(company.getByText("$10.00 a month")).toBeTruthy();
  expect(company.getByText("Close to the limit")).toBeTruthy();
  const teams = within(screen.getByRole("table", { name: "Teams" }));
  expect(teams.getByText("Support")).toBeTruthy();
  expect(teams.getByText("No team")).toBeTruthy();
});

it("sets a higher limit for one agent and keeps the rest", async () => {
  render(<SpendPage />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Limit for writer" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("A day"), {
    target: { value: "10" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalled());
  expect(mocks.update.mock.calls[0]?.[0]).toEqual({
    quotas: {
      user: {},
      agent: { daily: 2 },
      company: { monthly: 100 },
      agents: { agt_a: { daily: 10 } },
    },
    revision: 4,
  });
});
