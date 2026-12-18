import { Client } from "@xone/contracts/client";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { ToolboxPage } from "./toolbox-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      get: (...args: unknown[]) => mocks.get(...args),
    },
    secret: { list: vi.fn().mockResolvedValue([]) },
  },
}));

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/toolboxes/missing",
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
});

afterEach(() => clearClientCache());

it("maps a missing toolbox to a not-found state with a return link", async () => {
  mocks.get.mockRejectedValueOnce(new Client.Error(404, "Missing"));
  render(<ToolboxPage id="tbx_01900000-0000-7000-8000-000000000005" />);
  expect(await screen.findByText("Toolbox not found")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Back to toolboxes" }),
  ).toHaveAttribute("href", "/toolboxes");
});
