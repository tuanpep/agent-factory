import { fireEvent, screen } from "@testing-library/react";
import { Component, Fragment, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { Shell } from "./_components/shell";
import WorkspaceError from "./error";

vi.mock("next/navigation", () => ({
  usePathname: () => "/agents",
  useRouter: () => ({ replace: vi.fn() }),
}));

const STAMP = "2026-01-01T00:00:00.000Z";

const contributor = {
  id: "usr_01900000-0000-7000-8000-000000000002",
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

let shouldThrow = true;

function FlakyFeature() {
  if (shouldThrow) throw new Error("Feature render failed");
  return <p>Feature recovered</p>;
}

class FeatureBoundary extends Component<
  { children: ReactNode },
  { error?: unknown; attempt: number }
> {
  state: { error?: unknown; attempt: number } = { attempt: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  retry = () => {
    shouldThrow = false;
    this.setState((state) => ({
      error: undefined,
      attempt: state.attempt + 1,
    }));
  };

  render() {
    if (this.state.error !== undefined) {
      return <WorkspaceError error={this.state.error} retry={this.retry} />;
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

afterEach(() => {
  shouldThrow = true;
  vi.restoreAllMocks();
});

it("keeps the nav visible after a feature error and recovers on retry", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <Shell>
        <FeatureBoundary>
          <FlakyFeature />
        </FeatureBoundary>
      </Shell>
    </AuthProvider>,
  );

  expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "href",
    "/agents",
  );
  expect(screen.getByText("Something went wrong")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(screen.getByText("Feature recovered")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "href",
    "/agents",
  );
});
