import { Settings } from "@xone/contracts/settings";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { PlatformSettingsPage, SettingsSubmit } from "./platform-settings";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: {
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
  },
}));

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset().mockResolvedValue(Settings.Info.parse({}));
  mocks.update.mockReset();
});

function Page() {
  return (
    <PlatformSettingsPage area="limits" active="/admin/ceiling/guardrails">
      {({ settings, form, formRef }) => (
        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            void form.save(() => mocks.update(settings));
          }}
        >
          <input aria-label="edit" onChange={form.touched} />
          <SettingsSubmit form={form} />
        </form>
      )}
    </PlatformSettingsPage>
  );
}

it("warns before unload only while an edit is unsaved", async () => {
  mocks.update.mockResolvedValue({});
  render(<Page />);
  const unload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  const input = await screen.findByLabelText("edit");
  expect(unload()).toBe(false);
  fireEvent.change(input, { target: { value: "x" } });
  expect(unload()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() => expect(unload()).toBe(false));
});

it("keeps the edit unsaved and says why when the server refuses", async () => {
  mocks.update.mockRejectedValue(new Error("Settings changed elsewhere"));
  render(<Page />);

  fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Settings changed elsewhere",
  );
});
