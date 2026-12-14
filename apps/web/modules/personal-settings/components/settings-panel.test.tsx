import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { render } from "@/test-utils/render";

import { SettingsPanel } from "./settings-panel";

const setDensity = vi.fn();
const setMotion = vi.fn();
const setLocale = vi.fn();

vi.mock("@/lib/appearance/actions", () => ({
  setDensity: (value: string) => setDensity(value),
  setMotion: (value: string) => setMotion(value),
}));
vi.mock("@/lib/i18n/actions", () => ({
  setLocale: (value: string) => setLocale(value),
}));

const t = en.PersonalSettings.appearance;
// Mantine puts the description inside the switch label, so match the start.
const reduceMotion = { name: new RegExp(`^${t.reduceMotion}`) };

beforeEach(() => {
  setDensity.mockReset().mockResolvedValue(undefined);
  setMotion.mockReset().mockResolvedValue(undefined);
  setLocale.mockReset().mockResolvedValue(undefined);
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-mantine-color-scheme");
});

it("labels each appearance choice", () => {
  render(<SettingsPanel density="compact" motion="system" />);

  expect(
    screen.getByRole("radiogroup", { name: t.colorScheme }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("radiogroup", { name: t.density }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("radio", { name: t.densities.compact }),
  ).toBeChecked();
  expect(screen.getByRole("switch", reduceMotion)).not.toBeChecked();

  fireEvent.click(screen.getByRole("tab", { name: en.App.language }));
  expect(
    screen.getByRole("radiogroup", { name: en.App.language }),
  ).toBeInTheDocument();
});

it("switches to dark mode on this device", async () => {
  render(<SettingsPanel density="compact" motion="system" />);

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

it("saves density, motion and language", async () => {
  render(<SettingsPanel density="compact" motion="system" />);

  fireEvent.click(screen.getByRole("radio", { name: t.densities.comfortable }));
  fireEvent.click(screen.getByRole("switch", reduceMotion));
  fireEvent.click(screen.getByRole("tab", { name: en.App.language }));
  fireEvent.click(screen.getByRole("radio", { name: "Tiếng Việt" }));

  await waitFor(() => expect(setDensity).toHaveBeenCalledWith("comfortable"));
  expect(setMotion).toHaveBeenCalledWith("reduce");
  await waitFor(() => expect(setLocale).toHaveBeenCalledWith("vi"));
});

it("reports a setting that could not be saved", async () => {
  setDensity.mockRejectedValue(new Error("offline"));
  render(<SettingsPanel density="compact" motion="system" />);

  fireEvent.click(screen.getByRole("radio", { name: t.densities.comfortable }));

  expect(await screen.findByRole("alert")).toHaveTextContent(t.saveError);
});
