import { fireEvent, screen, waitFor } from "@testing-library/react";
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

it("shows an error summary, focuses the first invalid field and wires its error", async () => {
  render(<LoginPage />);
  const email = await screen.findByLabelText(/^Email/);
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  const summary = screen.getByRole("alert");
  expect(summary).toHaveTextContent("Fix these issues");
  expect(summary).toHaveTextContent("Email");
  await waitFor(() => expect(email).toHaveFocus());
  expect(mocks.login).not.toHaveBeenCalled();

  const describedBy = email.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  const errorText = describedBy
    ?.split(" ")
    .map((id) => document.getElementById(id)?.textContent?.trim())
    .filter(Boolean);
  expect(errorText?.length).toBeGreaterThan(0);
});

it("announces and focuses a failed sign-in alert", async () => {
  mocks.login.mockRejectedValueOnce(new Error("Invalid credentials"));
  render(<LoginPage />);
  fireEvent.change(await screen.findByLabelText(/^Email/), {
    target: { value: "alice@example.test" },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "wrong-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Invalid email or password.");
  await waitFor(() => expect(alert).toHaveFocus());
});
