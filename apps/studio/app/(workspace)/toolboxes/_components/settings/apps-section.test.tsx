import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AppsSection } from "./apps-section";

const mocks = vi.hoisted(() => ({ apps: vi.fn(), appResource: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: { toolbox: mocks },
}));

const detail = {
  id: "tbx_01900000-0000-7000-8000-000000000001",
  apps: { enabled: false, hosts: [] },
  draftApps: {
    shop_show: {
      visibility: ["model", "app"],
      hash: "b".repeat(64),
      size: 20,
      csp: { connectDomains: ["https://api.example.com"], resourceDomains: [] },
    },
  },
  publishedApps: {
    shop_show: { visibility: ["model", "app"], hash: "a".repeat(64) },
  },
} as unknown as Toolbox.Detail;

it("is off until an admin turns it on with exact hosts, and shows the HTML change as text", async () => {
  mocks.apps.mockResolvedValue(detail);
  mocks.appResource.mockImplementation((_: string, hash: string) =>
    Promise.resolve({
      html: hash.startsWith("a") ? "<p>old</p>" : "<img src=x>",
    }),
  );
  render(<AppsSection detail={detail} admin onDetailChange={() => {}} />);
  const toggle = screen.getByRole("switch") as HTMLInputElement;
  expect(toggle.checked).toBe(false);

  const hosts = screen.getByRole("textbox");
  fireEvent.change(hosts, { target: { value: "*" } });
  expect(
    (screen.getByRole("button", { name: "Save apps" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(hosts, { target: { value: "https://api.example.com" } });
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Save apps" }));
  await waitFor(() =>
    expect(mocks.apps).toHaveBeenCalledWith(detail.id, {
      enabled: true,
      hosts: ["https://api.example.com"],
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Review HTML changes" }));
  expect(await screen.findByText(/\+ <img src=x>/)).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
});
