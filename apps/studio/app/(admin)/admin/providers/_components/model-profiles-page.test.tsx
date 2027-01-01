import { Settings } from "@xone/contracts/settings";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { ModelProfilesPage } from "./model-profiles-page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: {
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
    provider: { list: () => Promise.resolve([]) },
  },
}));

it("saves the whole record with only the profiles taken from this tab", async () => {
  const stored = Settings.Info.parse({
    guardrails: ["grd_01900000-0000-7000-8000-000000000008"],
  });
  mocks.get.mockResolvedValue(stored);
  mocks.update.mockResolvedValue(stored);
  render(<ModelProfilesPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Save settings" }));
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith({
      ...stored,
      modelProfiles: stored.modelProfiles,
      compaction: { ...stored.compaction, model: stored.compaction.model },
    }),
  );
});
