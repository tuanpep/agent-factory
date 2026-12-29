import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Client } from "@xone/contracts/client";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { ConsentPage } from "./consent-page";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  decide: vi.fn(),
  logout: vi.fn(),
  reauth: new Set<() => void>(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: { logout: mocks.logout },
    oauth: { request: mocks.request, decide: mocks.decide },
  },
  onReauthRequired: (listener: () => void) => {
    mocks.reauth.add(listener);
    return () => mocks.reauth.delete(listener);
  },
}));

const consent = {
  status: "consent",
  requestID: "oar_one",
  client: { id: "ocl_one", name: "Desk app", host: null },
  redirectHost: "127.0.0.1:4567",
  loopback: true,
  account: { name: "Alice", email: "alice@example.test" },
  scopes: ["mcp"],
  expiresAt: "2030-01-01T00:00:00.000Z",
};
const back = "http://127.0.0.1:4567/callback?code=abc";

function open() {
  const navigate = { signIn: vi.fn(), leave: vi.fn() };
  render(<ConsentPage navigate={navigate} />);
  return navigate;
}

const button = (name: string) => screen.findByRole("button", { name });

beforeEach(() => {
  mocks.request.mockReset().mockResolvedValue(consent);
  mocks.decide.mockReset().mockResolvedValue({ redirectTo: back });
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.reauth.clear();
  window.history.replaceState(null, "", "/oauth/authorize?client_id=ocl_one");
});

it("sends the raw query and asks, with approvals off", async () => {
  const navigate = open();
  await button("Allow");
  expect(mocks.request).toHaveBeenCalledWith({ query: "client_id=ocl_one" });
  expect(screen.getByText("Added by your administrator")).toBeVisible();
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(
    screen.getByText("This goes to a program on this computer"),
  ).toBeVisible();
  expect(mocks.decide).not.toHaveBeenCalled();
  expect(navigate.leave).not.toHaveBeenCalled();
});

it.each([
  ["Allow", true, true],
  ["Deny", false, false],
])("%s answers and returns to the app", async (name, approve, approvals) => {
  const navigate = open();
  await button("Allow");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(await button(name));
  await waitFor(() => expect(navigate.leave).toHaveBeenCalledWith(back));
  expect(mocks.decide).toHaveBeenCalledWith("oar_one", { approve, approvals });
  await waitFor(() => expect(navigate.leave).toHaveBeenCalledWith(back));
});

it.each(["javascript:alert(1)", "https://evil.example/cb"])(
  "never goes to %s",
  async (redirectTo) => {
    mocks.decide.mockResolvedValue({ redirectTo });
    const navigate = open();
    fireEvent.click(await button("Allow"));
    expect(
      await screen.findByText("The return address is not safe"),
    ).toBeVisible();
    expect(navigate.leave).not.toHaveBeenCalled();
  },
);

it("says an expired or used request has ended and stays", async () => {
  mocks.decide.mockRejectedValue(new Client.Error(404, "ended"));
  const navigate = open();
  fireEvent.click(await button("Allow"));
  expect(await screen.findByText("This request has ended")).toBeVisible();
  expect(navigate.leave).not.toHaveBeenCalled();
});

it("keeps the request while the person confirms who they are", async () => {
  mocks.decide.mockImplementationOnce(async () => {
    mocks.reauth.forEach((listener) => listener());
    throw new Client.Error(401, "Confirm your identity to continue");
  });
  const navigate = open();
  fireEvent.click(await button("Allow"));
  fireEvent.click(await button("Cancel"));
  expect(await screen.findByText("Confirm it's you")).toBeVisible();
  fireEvent.click(await button("Allow"));
  await waitFor(() => expect(navigate.leave).toHaveBeenCalledWith(back));
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it("shows a faulty request and goes back only when asked", async () => {
  mocks.request.mockResolvedValue({
    status: "error",
    error: "invalid_scope",
    errorDescription: "The only scope is mcp",
    redirectTo: "https://app.example/cb?error=invalid_scope",
  });
  const navigate = open();
  const go = await button("Return to app.example with this error");
  expect(navigate.leave).not.toHaveBeenCalled();
  fireEvent.click(go);
  expect(navigate.leave).toHaveBeenCalledWith(
    "https://app.example/cb?error=invalid_scope",
  );
});

it("shows a refused request without any way to the app", async () => {
  mocks.request.mockRejectedValue(new Client.Error(400, "Unknown client"));
  open();
  expect(await screen.findByText("Unknown client")).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});

it("sends a signed-out person to sign in and back to the same request", async () => {
  mocks.request.mockRejectedValue(new Client.Error(401, "Sign in is required"));
  const navigate = open();
  await waitFor(() =>
    expect(navigate.signIn).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/oauth/authorize?client_id=ocl_one")}`,
    ),
  );
});
