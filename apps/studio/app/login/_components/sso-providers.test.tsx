import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";

import { SsoProviders } from "./sso-providers";

const mocks = vi.hoisted(() => ({
  providers: vi.fn(),
  start: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      ssoProviders: (...args: unknown[]) => mocks.providers(...args),
      ssoStart: (...args: unknown[]) => mocks.start(...args),
    },
  },
}));

beforeEach(() => {
  mocks.providers.mockReset();
  mocks.start.mockReset();
});

it("lists configured providers and starts sign-in", async () => {
  mocks.providers.mockResolvedValue([
    { id: "acme", name: "Acme" },
    { id: "okta", name: "Okta" },
  ]);
  mocks.start.mockResolvedValue({
    authorizationUrl: "https://id.example.test/auth",
  });
  const navigate = vi.fn();
  render(<SsoProviders navigate={navigate} />);

  const acme = await screen.findByRole("button", {
    name: "Continue with Acme",
  });
  expect(
    screen.getByRole("button", { name: "Continue with Okta" }),
  ).toBeInTheDocument();

  fireEvent.click(acme);
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith("https://id.example.test/auth"),
  );
  expect(mocks.start).toHaveBeenCalledWith({ provider: "acme" });
});

it("renders nothing when no provider is configured", async () => {
  mocks.providers.mockResolvedValue([]);
  render(<SsoProviders />);

  await waitFor(() => expect(mocks.providers).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("uses Google and GitHub labels when the provider is branded", async () => {
  mocks.providers.mockResolvedValue([
    { id: "okta", name: "Okta" },
    { id: "github", name: "GitHub", brand: "github" },
    { id: "google", name: "Google", brand: "google" },
  ]);
  render(<SsoProviders />);

  const buttons = await screen.findAllByRole("button");
  expect(buttons.map((button) => button.textContent)).toEqual([
    "Continue with Google",
    "Continue with GitHub",
    "Continue with Okta",
  ]);
});

it("reports when sign-in could not start", async () => {
  mocks.providers.mockResolvedValue([{ id: "acme", name: "Acme" }]);
  mocks.start.mockRejectedValue(new Error("offline"));
  render(<SsoProviders />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Continue with Acme" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t start single sign-on. Try again.",
  );
});
