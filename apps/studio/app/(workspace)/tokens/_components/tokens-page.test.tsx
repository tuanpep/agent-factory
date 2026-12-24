import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { TokensPage } from "./tokens-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    token: {
      list: (...args: unknown[]) => mocks.list(...args),
      revoke: (...args: unknown[]) => mocks.revoke(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const TOKEN_ID = "pat_01900000-0000-7000-8000-000000000001";

const token = {
  id: TOKEN_ID,
  name: "CI pipeline",
  scopes: ["read", "write"],
  expiresAt: "2026-04-01T00:00:00.000Z",
  createdAt: STAMP,
  lastUsedAt: null,
};

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.revoke.mockReset();
});

afterEach(() => clearClientCache());

it("lists token metadata without raw values and revokes a token", async () => {
  mocks.list.mockResolvedValue([token]);
  mocks.revoke.mockResolvedValue(undefined);
  render(<TokensPage />);

  expect(await screen.findByText("CI pipeline")).toBeInTheDocument();
  expect(screen.getByText("Read")).toBeInTheDocument();
  expect(screen.getByText("Write")).toBeInTheDocument();
  expect(screen.getByText("Never")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Create token" })).toHaveAttribute(
    "href",
    "/tokens/new",
  );

  fireEvent.click(screen.getByRole("button", { name: "Revoke CI pipeline" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent(
    "Clients using this token will stop working immediately.",
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Revoke token" }));

  await waitFor(() => expect(mocks.revoke).toHaveBeenCalledWith(TOKEN_ID));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Revoked token CI pipeline.",
  );
});

it("shows a create action when there are no tokens", async () => {
  mocks.list.mockResolvedValue([]);
  render(<TokensPage />);

  expect(await screen.findByText("No access tokens")).toBeInTheDocument();
  const createLinks = screen.getAllByRole("link", { name: "Create token" });
  expect(createLinks.length).toBeGreaterThan(0);
  createLinks.forEach((link) =>
    expect(link).toHaveAttribute("href", "/tokens/new"),
  );
});

it("renders Vietnamese copy in the vi locale", async () => {
  mocks.list.mockResolvedValue([token]);
  render(<TokensPage />, { locale: "vi" });
  expect(
    screen.getByRole("heading", { name: "Cài đặt tài khoản" }),
  ).toBeInTheDocument();
  await screen.findByText("CI pipeline");
});
