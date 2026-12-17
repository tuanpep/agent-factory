import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import en from "../messages/en.json";
import { render } from "../testing/render";

import { SettingsDialog } from "./settings-dialog";

vi.mock("../i18n/actions", () => ({
  setLocale: vi.fn().mockResolvedValue(undefined),
}));

it("shows the shared settings dialog with General in its sidebar", async () => {
  render(<SettingsDialog opened onClose={() => {}} />);

  expect(
    await screen.findByRole("dialog", { name: en.Shell.settings }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("tab", { name: en.PersonalSettings.general.title }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("combobox", {
      name: en.PersonalSettings.appearance.title,
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: en.App.language }),
  ).toBeInTheDocument();
});
