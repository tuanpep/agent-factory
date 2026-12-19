import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import en from "../messages/en.json";
import { render } from "../testing/render";

import { SettingsPanel } from "./settings-panel";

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

it("lists linked identities in Account and unlinks one", async () => {
  const load = vi
    .fn()
    .mockResolvedValue([{ provider: "acme", name: "Acme", subject: "sub-1" }]);
  const unlink = vi.fn().mockResolvedValue(undefined);
  render(<SettingsPanel account={{ load, unlink }} />);

  fireEvent.click(
    screen.getByRole("tab", { name: en.PersonalSettings.account.title }),
  );
  expect(await screen.findByText("Acme")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Unlink Acme" }));

  await waitFor(() => expect(unlink).toHaveBeenCalledWith("acme", "sub-1"));
  await waitFor(() => expect(screen.queryByText("Acme")).toBeNull());
});
