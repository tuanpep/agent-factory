import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import vietnamese from "../messages/vi.json";
import { render } from "../testing/render";

import { SsoProviders, type SignInSource } from "./sso-providers";

const providers = vi.fn<SignInSource["providers"]>();
const start = vi.fn<SignInSource["start"]>();
const source: SignInSource = { providers, start };

beforeEach(() => {
  providers.mockReset();
  start.mockReset();
  start.mockResolvedValue({
    authorizationUrl: "https://id.example.test/auth",
  });
});

const button = (name: string) => screen.findByRole("button", { name });

it("lists configured providers and starts sign-in", async () => {
  providers.mockResolvedValue([
    { id: "acme", name: "Acme" },
    { id: "okta", name: "Okta", type: "oidc" },
  ]);
  const navigate = vi.fn();
  render(<SsoProviders source={source} navigate={navigate} />);

  const acme = await button("Sign in with Acme");
  const okta = await button("Sign in with Okta");
  expect(okta.querySelector("svg")).toBeNull();

  fireEvent.click(acme);
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith("https://id.example.test/auth"),
  );
  expect(start).toHaveBeenCalledWith({ provider: "acme" });
});

it("offers Google and GitHub under their own names, with a decorative mark", async () => {
  providers.mockResolvedValue([
    { id: "a", name: "Workforce", type: "google" },
    { id: "b", name: "Engineering", type: "github" },
  ]);
  render(<SsoProviders source={source} />);

  // The accessible name is the text alone: the mark beside it is hidden from assistive technology.
  const google = await button("Sign in with Google");
  const github = await button("Sign in with GitHub");
  expect(screen.queryByText(/Workforce|Engineering/)).toBeNull();
  const fills = [...google.querySelectorAll("path")].map((path) =>
    path.getAttribute("fill"),
  );
  expect(fills).toEqual(["#EA4335", "#4285F4", "#FBBC05", "#34A853"]);
  expect(google.querySelector('[data-provider="google"]')).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(github.querySelector('[data-provider="github"]')).toHaveAttribute(
    "aria-hidden",
    "true",
  );
});

it("passes where to land after sign-in", async () => {
  providers.mockResolvedValue([{ id: "acme", name: "Acme" }]);
  render(<SsoProviders source={source} navigate={vi.fn()} next="/agents" />);

  fireEvent.click(await button("Sign in with Acme"));
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith({ provider: "acme", next: "/agents" }),
  );
});

it("renders nothing when no provider is configured", async () => {
  providers.mockResolvedValue([]);
  render(<SsoProviders source={source} />);

  await waitFor(() => expect(providers).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("renders nothing when the list cannot be loaded", async () => {
  providers.mockRejectedValue(new Error("offline"));
  render(<SsoProviders source={source} />);

  await waitFor(() => expect(providers).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("button")).toBeNull();
});

it("separates the buttons only where the site asks for it", async () => {
  providers.mockResolvedValue([{ id: "acme", name: "Acme" }]);
  const shown = render(<SsoProviders source={source} />);
  await button("Sign in with Acme");
  expect(screen.getByRole("separator")).toBeInTheDocument();
  shown.unmount();

  render(<SsoProviders source={source} divider={false} />);
  await button("Sign in with Acme");
  expect(screen.queryByRole("separator")).toBeNull();
});

it("reports when sign-in could not start", async () => {
  providers.mockResolvedValue([{ id: "acme", name: "Acme" }]);
  start.mockRejectedValue(new Error("offline"));
  render(<SsoProviders source={source} />);

  fireEvent.click(await button("Sign in with Acme"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn’t start single sign-on. Try again.",
  );
});

it("speaks the site's language", async () => {
  providers.mockResolvedValue([{ id: "a", name: "A", type: "google" }]);
  render(<SsoProviders source={source} />, {
    locale: "vi",
    messages: vietnamese,
  });

  expect(await button("Đăng nhập với Google")).toBeInTheDocument();
});
