import { screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { LoginPage } from "./login-page";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  login: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      me: (...args: unknown[]) => mocks.me(...args),
      login: (...args: unknown[]) => mocks.login(...args),
    },
  },
}));

beforeEach(() => {
  mocks.me
    .mockReset()
    .mockRejectedValue(
      Object.assign(new Error("Sign in is required"), { status: 401 }),
    );
  mocks.login.mockReset();
  mocks.replace.mockReset();
  mocks.searchParams = new URLSearchParams();
});

it("shows the changed-password notice on the sign-in form", async () => {
  mocks.searchParams = new URLSearchParams("passwordChanged=1");
  render(<LoginPage />);

  expect(
    await screen.findByText(
      "Password changed. Sign in with your new password.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Password changed. Sign in with your new password.",
  );
});

it("hides the changed-password notice for a plain sign-in", async () => {
  render(<LoginPage />);

  expect(await screen.findByLabelText(/^Email/)).toBeInTheDocument();
  expect(
    screen.queryByText("Password changed. Sign in with your new password."),
  ).toBeNull();
});
