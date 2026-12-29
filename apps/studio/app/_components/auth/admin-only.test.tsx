import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { inWorkspace, MEMBER } from "@/test/workspace";
import { AdminOnly, AuthorOnly, BuilderOnly } from "./admin-only";
import { AuthProvider } from "./auth-context";

function renderAs(
  role: string,
  workspacesEnforced: boolean,
  page: "author" | "admin",
) {
  const user = {
    id: "usr_01900000-0000-7000-8000-000000000002",
    email: "alice@example.test",
    name: "Alice",
    role: "contributor" as const,
    disabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    workspacesEnforced,
    workspaces: [{ id: "wsp_one", slug: "one", name: "One", role }],
  };
  const Gate = page === "author" ? AuthorOnly : AdminOnly;
  render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <Gate>Editor</Gate>
    </AuthProvider>,
  );
}

it("opens creation pages to workspace builders and keeps admin pages closed", () => {
  renderAs("builder", true, "author");
  expect(screen.getByText("Editor")).toBeInTheDocument();
  renderAs("builder", true, "admin");
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
});

it("asks workspace viewers for the builder role", () => {
  renderAs("viewer", true, "author");
  expect(screen.getByText("Builder role required")).toBeInTheDocument();
});

it("keeps the administrator refusal while isolation is off", () => {
  renderAs("builder", false, "author");
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
});

it.each([
  ["viewer", true, false],
  ["builder", true, true],
  ["viewer", false, true],
] as const)(
  "opens builder pages to a %s with isolation %s: %s",
  (role, enforced, open) => {
    render(
      <AuthProvider
        value={{ user: inWorkspace(MEMBER, role, enforced), logout: vi.fn() }}
      >
        <BuilderOnly>Editor</BuilderOnly>
      </AuthProvider>,
    );
    expect(screen.queryByText("Editor") !== null).toBe(open);
    expect(screen.queryByText("Builder role required") !== null).toBe(!open);
  },
);
