import { Settings } from "@xone/contracts/settings";
import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SettingsPage } from "./settings-page";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: { get: (...args: unknown[]) => mocks.get(...args) },
    registry: { list: () => Promise.resolve([]) },
    provider: { list: () => Promise.resolve([]) },
  },
}));

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
});

it("warns when stored settings still allow every tool by wildcard", async () => {
  mocks.get.mockResolvedValue(
    Settings.Info.parse({
      permission: { "*": "allow", write_file: "ask" },
    }),
  );
  render(<SettingsPage />);

  expect(
    await screen.findByText("Stored permissions allow every tool"),
  ).toBeInTheDocument();
});

it("does not warn for the fail-closed default", async () => {
  mocks.get.mockResolvedValue(Settings.Info.parse({}));
  render(<SettingsPage />);

  expect(await screen.findByText("OIDC providers")).toBeInTheDocument();
  expect(
    screen.queryByText("Stored permissions allow every tool"),
  ).toBeNull();
});
