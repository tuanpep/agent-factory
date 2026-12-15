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
beforeEach(() => {
  setLocale.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-mantine-color-scheme");
});

it("offers color and language, but no density or motion preferences", () => {
  render(<SettingsPanel />);

  expect(
    screen.getByRole("radiogroup", { name: t.colorScheme }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup", { name: "Density" })).toBeNull();
  expect(screen.queryByRole("switch", { name: /^Reduce motion/ })).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: en.App.language }));
  expect(
    screen.getByRole("radiogroup", { name: en.App.language }),
  ).toBeInTheDocument();
});

it("switches to dark mode on this device", async () => {
  render(<SettingsPanel />);

  fireEvent.click(screen.getByRole("radio", { name: t.colorSchemes.dark }));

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

  fireEvent.click(screen.getByRole("tab", { name: en.App.language }));
  fireEvent.click(screen.getByRole("radio", { name: "Tiếng Việt" }));

  await waitFor(() => expect(setLocale).toHaveBeenCalledWith("vi"));
});

it("reports when the language could not be saved", async () => {
  setLocale.mockRejectedValue(new Error("offline"));
  render(<SettingsPanel />);

  fireEvent.click(screen.getByRole("tab", { name: en.App.language }));
  fireEvent.click(screen.getByRole("radio", { name: "Tiếng Việt" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    en.App.languageError,
  );
});
