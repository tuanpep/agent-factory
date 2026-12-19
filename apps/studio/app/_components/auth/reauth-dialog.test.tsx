import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";

import { ReauthDialog } from "./reauth-dialog";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return { listeners, reauth: vi.fn() };
});

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: { reauth: (...args: unknown[]) => mocks.reauth(...args) },
  },
  onReauthRequired: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => {
      mocks.listeners.delete(listener);
    };
  },
}));

beforeEach(() => {
  mocks.listeners.clear();
  mocks.reauth.mockReset();
});

function open() {
  render(<ReauthDialog />);
  act(() => {
    mocks.listeners.forEach((listener) => listener());
  });
  return screen.findByRole("dialog", { name: "Confirm your identity" });
}

it("asks for password and code, then confirms with the server", async () => {
  mocks.reauth.mockResolvedValue({
    authenticatedAt: "2026-01-01T00:00:00.000Z",
  });
  await open();

  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "secret" },
  });
  fireEvent.change(screen.getByLabelText(/^Authentication code/), {
    target: { value: " 123456 " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  await waitFor(() =>
    expect(mocks.reauth).toHaveBeenCalledWith({
      password: "secret",
      code: "123456",
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("requires a password and shows server failures", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(mocks.reauth).not.toHaveBeenCalled();
  expect(await screen.findByText("Required")).toBeInTheDocument();

  mocks.reauth.mockRejectedValue(new Error("Current password is incorrect"));
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "wrong" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Current password is incorrect",
  );
});
