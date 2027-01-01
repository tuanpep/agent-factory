import { Usage } from "@xone/contracts/usage";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { UsagePage } from "./usage-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    usage: {
      get: (...args: unknown[]) => mocks.get(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

const report = Usage.Report.parse({
  groupBy: "agent",
  rows: [
    {
      key: "agt_1",
      label: "Assistant",
      runs: 2,
      usage: { input: 100, output: 40, total: 140, cached: 10, cost: 0.25 },
    },
  ],
  totals: { input: 100, output: 40, total: 140, cached: 10, cost: 0.25 },
  generatedAt: STAMP,
});

beforeEach(() => {
  mocks.search = "";
  mocks.get.mockReset().mockResolvedValue(report);
});

describe("UsagePage", () => {
  it("loads grouped usage and renders rows and totals", async () => {
    render(<UsagePage />);

    expect(screen.getByRole("heading", { name: "Usage" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Group by" })).toHaveValue(
      "Agent",
    );
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith({ groupBy: "agent" }),
    );
    expect(await screen.findByText("Assistant")).toBeInTheDocument();
    expect(screen.getAllByText("$0.25")).toHaveLength(2);
    expect(screen.getAllByText("Total tokens").length).toBeGreaterThan(0);
  });

  it("offers an origin filter defaulting to all origins", async () => {
    render(<UsagePage />);
    expect(screen.getByRole("combobox", { name: "Origin" })).toHaveValue(
      "All origins",
    );
    expect(await screen.findByText("Assistant")).toBeInTheDocument();
  });

  it("opens on the origin a link asked for", async () => {
    mocks.search = "origin=a2a";
    render(<UsagePage />);
    expect(screen.getByRole("combobox", { name: "Origin" })).toHaveValue("A2A");
    await waitFor(() =>
      expect(mocks.get).toHaveBeenCalledWith({
        groupBy: "agent",
        origin: "a2a",
      }),
    );
  });
});
