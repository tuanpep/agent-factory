import { Settings } from "@xone/contracts/settings";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SettingsPage } from "./settings-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  secrets: vi.fn(async () => [] as { name: string }[]),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: { get: (...args: unknown[]) => mocks.get(...args) },
    registry: { list: () => Promise.resolve([]) },
    provider: { list: () => Promise.resolve([]) },
    secret: { list: () => mocks.secrets() },
  },
}));

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
});

it("warns when stored settings still allow every tool by wildcard", async () => {
  mocks.get.mockResolvedValue(
    Settings.Info.parse({
      permission: { "*": "allow", write_file: "ask" },
    }),
  );
  render(<SettingsPage />);

  expect(
    await screen.findByText("Stored permissions allow every tool"),
  ).toBeInTheDocument();
});

it("does not warn for the fail-closed default", async () => {
  mocks.get.mockResolvedValue(Settings.Info.parse({}));
  render(<SettingsPage />);

  expect(await screen.findByText("Sign-in providers")).toBeInTheDocument();
  expect(screen.queryByText("Stored permissions allow every tool")).toBeNull();
});

const provider = (overrides: Record<string, unknown>) => ({
  clientID: "client-1",
  clientSecretRef: "OIDC_CLIENT_SECRET",
  ...overrides,
});

async function open(providers: unknown[] = []) {
  mocks.get.mockResolvedValue(Settings.Info.parse({ sso: { providers } }));
  render(<SettingsPage />);
  await screen.findByText("Sign-in providers");
}

async function add(type: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
  // jsdom never finishes the menu's transition, so a reopened menu still reads as hidden.
  fireEvent.click(
    await screen.findByRole("menuitem", { name: type, hidden: true }),
  );
}

const group = (name: string) => within(screen.getByRole("group", { name }));
const field = (name: string, label: string) =>
  group(name).getByRole("textbox", { name: new RegExp(`^${label}`) });

it("prefills Google and GitHub without reusing an ID or a secret name", async () => {
  mocks.secrets.mockResolvedValue([{ name: "GITHUB_CLIENT_SECRET" }]);
  await open([provider({ id: "google", name: "Work", type: "google" })]);
  await waitFor(() => expect(mocks.secrets).toHaveBeenCalled());

  await add("Google");
  expect(field("Google", "Provider ID")).toHaveValue("google-2");
  expect(field("Google", "Name")).toHaveValue("Google");
  expect(field("Google", "Secret name")).toHaveValue("GOOGLE_CLIENT_SECRET");
  expect(field("Google", "Type")).toHaveValue("Google");

  await add("GitHub");
  expect(field("GitHub", "Secret name")).toHaveValue("GITHUB_CLIENT_SECRET_2");
  // A known provider has a fixed issuer and never creates admins.
  expect(group("GitHub").queryByRole("textbox", { name: /Issuer/ })).toBeNull();
  expect(group("GitHub").queryByRole("combobox", { name: /role/ })).toBeNull();
});

it("locks the ID and type of a saved provider, and keeps an OIDC provider with Google's issuer editable", async () => {
  await open([
    provider({
      id: "legacy",
      name: "Legacy",
      issuer: "https://accounts.google.com",
    }),
  ]);

  expect(field("Legacy", "Provider ID")).toHaveAttribute("readonly");
  expect(field("Legacy", "Type")).toHaveAttribute("readonly");
  expect(field("Legacy", "Type")).toHaveValue("Custom OIDC");
  expect(field("Legacy", "Issuer URL")).toHaveValue(
    "https://accounts.google.com",
  );
  await add("Custom OIDC");
  expect(field("Provider", "Provider ID")).not.toHaveAttribute("readonly");
});

it("shows the callback URL for this site and says Chat needs its own", async () => {
  await open();

  expect(
    screen.getByText(`${window.location.origin}/api/auth/sso/callback`),
  ).toBeInTheDocument();
  expect(screen.getByText(/Chat has its own address/)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Copy callback URL" }),
  ).toBeInTheDocument();
});

it("warns when auto-provision could let strangers register", async () => {
  await open([
    provider({
      id: "g",
      name: "G",
      type: "google",
      allowedEmailDomains: ["gmail.com", "example.test"],
    }),
  ]);
  expect(screen.queryByText(/anyone with such an address/)).toBeNull();
  fireEvent.click(group("G").getByRole("switch"));
  expect(screen.getByText(/gmail\.com\), so anyone/)).toBeInTheDocument();

  await add("GitHub");
  expect(screen.queryByText(/former colleague/)).toBeNull();
  fireEvent.click(group("GitHub").getByRole("switch"));
  expect(screen.getByText(/former colleague/)).toBeInTheDocument();
  expect(
    screen.getAllByText(/nobody can register or link by email/),
  ).toHaveLength(2);
});
