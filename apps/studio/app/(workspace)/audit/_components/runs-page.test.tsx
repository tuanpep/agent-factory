import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { RunsPage } from "./runs-page";

const mocks = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: { run: { list: () => mocks.list() } },
}));

const contributor = {
  id: "usr_01900000-0000-7000-8000-000000000002",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor" as const,
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

it("shows a contributor their runs without any audit log tab", async () => {
  mocks.list.mockResolvedValue({ items: [], nextCursor: null });
  render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <RunsPage />
    </AuthProvider>,
  );

  expect(await screen.findByText("No matching runs")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Runs" })).toBeInTheDocument();
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});
