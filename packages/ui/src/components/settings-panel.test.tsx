import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import en from "../messages/en.json";
import { render } from "../testing/render";

import { SettingsPanel, type AccountSettingsSource } from "./settings-panel";

const setLocale = vi.fn();

vi.mock("../i18n/actions", () => ({
  setLocale: (value: string) => setLocale(value),
}));

const t = en.PersonalSettings.appearance;

async function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  fireEvent.click(
    await screen.findByRole("option", { name: option, hidden: true }),
  );
}

beforeEach(() => {
  setLocale.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-mantine-color-scheme");
});

it("puts appearance and language in the General section using selects", () => {
  render(<SettingsPanel />);

  expect(
    screen.getByRole("tab", { name: en.PersonalSettings.general.title }),
  ).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: t.title })).toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: en.App.language }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "Density" })).toBeNull();
  expect(screen.queryByRole("switch", { name: /^Reduce motion/ })).toBeNull();
});

it("switches to dark mode on this device", async () => {
  render(<SettingsPanel />);

  await choose(t.title, t.colorSchemes.dark);

  await waitFor(() =>
    expect(document.documentElement).toHaveAttribute(
      "data-mantine-color-scheme",
      "dark",
    ),
  );
  expect(window.localStorage.getItem("mantine-color-scheme-value")).toBe(
    "dark",
  );
});

it("saves the language", async () => {
  render(<SettingsPanel />);

  await choose(en.App.language, "Tiếng Việt");

  await waitFor(() => expect(setLocale).toHaveBeenCalledWith("vi"));
});

it("reports when the language could not be saved", async () => {
  setLocale.mockRejectedValue(new Error("offline"));
  render(<SettingsPanel />);

  await choose(en.App.language, "Tiếng Việt");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    en.App.languageError,
  );
});

const account = en.PersonalSettings.account;

function source(overrides: Partial<AccountSettingsSource> = {}) {
  return {
    load: vi
      .fn()
      .mockResolvedValue([
        { provider: "acme", name: "Acme", subject: "sub-1" },
      ]),
    unlink: vi.fn().mockResolvedValue(undefined),
    providers: vi.fn().mockResolvedValue([
      { id: "acme", name: "Acme" },
      { id: "google", name: "Google" },
    ]),
    connect: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

const openAccount = () =>
  fireEvent.click(screen.getByRole("tab", { name: account.title }));

it("lists linked identities in Account and unlinks one", async () => {
  const value = source();
  render(<SettingsPanel account={value} />);

  openAccount();
  expect(await screen.findByText("Acme")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Unlink Acme" }));

  await waitFor(() =>
    expect(value.unlink).toHaveBeenCalledWith("acme", "sub-1"),
  );
  // Once unlinked, the provider is offered again.
  expect(
    await screen.findByRole("button", { name: "Connect Acme" }),
  ).toBeInTheDocument();
});

it("offers to connect only providers that are not linked", async () => {
  const value = source();
  render(<SettingsPanel account={value} />);

  openAccount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Connect Google" }),
  );
  expect(screen.queryByRole("button", { name: "Connect Acme" })).toBeNull();
  await waitFor(() => expect(value.connect).toHaveBeenCalledWith("google"));
});

it("offers Google and GitHub under their own names, with their marks", async () => {
  const value = source({
    load: vi.fn().mockResolvedValue([]),
    providers: vi.fn().mockResolvedValue([
      { id: "a", name: "Workforce", type: "google" },
      { id: "b", name: "Engineering", type: "github" },
      { id: "c", name: "Okta", type: "oidc" },
    ]),
  });
  render(<SettingsPanel account={value} />);
  openAccount();

  expect(
    await screen.findByRole("button", { name: "Connect Google" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Connect GitHub" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Connect Okta" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Workforce")).toBeNull();
  const panel = screen.getByRole("tabpanel");
  expect(panel.querySelector('[data-provider="google"]')).not.toBeNull();
  expect(panel.querySelector('[data-provider="github"]')).not.toBeNull();
});

it("names a connected Google or GitHub as it did before connecting", async () => {
  const value = source({
    load: vi.fn().mockResolvedValue([
      { provider: "b", name: "Engineering", subject: "1" },
      { provider: "gone", name: "Old SSO", subject: "2" },
    ]),
    providers: vi
      .fn()
      .mockResolvedValue([{ id: "b", name: "Engineering", type: "github" }]),
  });
  render(<SettingsPanel account={value} />);
  openAccount();

  expect(
    await screen.findByRole("button", { name: "Unlink GitHub" }),
  ).toBeInTheDocument();
  // A provider that is no longer configured keeps the name stored with the identity.
  expect(
    screen.getByRole("button", { name: "Unlink Old SSO" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Engineering")).toBeNull();
});

it("explains how to confirm identity when a change needs a recent sign-in", async () => {
  const refused = () =>
    Promise.reject(Object.assign(new Error("Confirm"), { status: 401 }));
  render(
    <SettingsPanel
      account={source({ connect: vi.fn(refused), unlink: vi.fn(refused) })}
    />,
  );

  openAccount();
  for (const name of ["Connect Google", "Unlink Acme"]) {
    fireEvent.click(await screen.findByRole("button", { name }));
    expect(await screen.findByRole("alert")).toHaveTextContent(account.reauth);
  }
});

it("opens on Account and says how connecting went", async () => {
  const { unmount } = render(
    <SettingsPanel account={source()} linkResult={{ linked: true }} />,
  );
  expect(await screen.findByRole("status")).toHaveTextContent(account.linked);
  unmount();

  render(
    <SettingsPanel
      account={source()}
      linkResult={{ linked: false, error: "already_linked" }}
    />,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    account.errors.already_linked,
  );
});
