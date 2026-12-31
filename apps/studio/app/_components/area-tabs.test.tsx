import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AreaTabs } from "./area-tabs";
import { AuthProvider, type Session } from "./auth/auth-context";

const user = {
  id: "usr_01900000-0000-7000-8000-000000000001",
  email: "a@example.test",
  name: "A",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function session(role: "admin" | "contributor"): Session {
  return { user: { ...user, role }, logout: vi.fn() };
}

it("links each tab of an area to its route and marks the current one", () => {
  render(
    <AuthProvider value={session("contributor")}>
      <AreaTabs area="account" active="/tokens" />
    </AuthProvider>,
  );

  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "Security",
    "Secrets",
    "Connections",
    "Sessions",
    "Access tokens",
  ]);
  expect(screen.getByRole("tab", { name: "Access tokens" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("tab", { name: "Secrets" })).toHaveAttribute(
    "href",
    "/secrets",
  );
});

it("offers a contributor no strip where only one tab is open to them", () => {
  render(
    <AuthProvider value={session("contributor")}>
      <AreaTabs area="limits" active="/admin/ceiling" />
    </AuthProvider>,
  );
  expect(screen.queryByRole("tablist")).toBeNull();
});

it("shows an admin the admin tabs", () => {
  render(
    <AuthProvider value={session("admin")}>
      <AreaTabs area="limits" active="/admin/ceiling" />
    </AuthProvider>,
  );
  expect(
    screen.getByRole("tab", { name: "Platform guardrails" }),
  ).toHaveAttribute("href", "/admin/ceiling/guardrails");
});
