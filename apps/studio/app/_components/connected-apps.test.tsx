import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "../_lib/use-request";
import { ConnectedApps } from "./connected-apps";

const mocks = vi.hoisted(() => ({ grants: vi.fn(), removeGrant: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({ client: { oauth: mocks } }));

const grant = {
  id: "ogr_one",
  userID: "usr_one",
  clientID: "https://app.example/client.json",
  clientName: "Desk app",
  redirectHost: "127.0.0.1:4567",
  approvals: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2030-01-01T00:00:00.000Z",
  lastUsedAt: null,
};

beforeEach(() => {
  clearClientCache();
  mocks.grants.mockReset().mockResolvedValueOnce([grant]).mockResolvedValue([]);
  mocks.removeGrant.mockReset().mockResolvedValue(undefined);
});

it("lists a person's apps and removes one after asking", async () => {
  render(<ConnectedApps userID="usr_one" />);
  expect(await screen.findByText("Desk app")).toBeVisible();
  expect(mocks.grants).toHaveBeenCalledWith("usr_one");
  expect(screen.getByText("Never used")).toBeVisible();
  expect(screen.getByText("Can answer approval requests")).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: /^Remove Desk app/ }));
  expect(mocks.removeGrant).not.toHaveBeenCalled();
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
  await waitFor(() =>
    expect(mocks.removeGrant).toHaveBeenCalledWith("ogr_one"),
  );
  expect(await screen.findByText("No apps are connected.")).toBeVisible();
});
