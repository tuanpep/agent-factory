import type { AgentPlugin } from "@xone/contracts/agent-plugin";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { PluginExportPage } from "./plugin-export";

const mocks = vi.hoisted(() => ({
  items: vi.fn(),
  list: vi.fn(),
  version: vi.fn(),
  export: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@/app/_lib/download", () => ({ downloadBlob: mocks.download }));
vi.mock("@/app/_lib/client", () => ({
  client: {
    registry: { items: mocks.items },
    toolbox: { list: mocks.list, version: mocks.version },
    plugin: { export: mocks.export },
  },
}));

const exported: AgentPlugin.Export = {
  plugin: { name: "demo" },
  files: [{ path: "plugin.json", content: btoa("{}") }],
  included: [{ id: "skl_1", kind: "skill", name: "review", version: 3 }],
  omitted: [
    {
      id: "tbx_1",
      name: "search",
      field: "headers.Authorization",
      reason: "secret",
      message: "It is or looks like a credential",
    },
  ],
};

beforeEach(() => {
  clearClientCache();
  mocks.items.mockReset().mockResolvedValue([
    {
      id: "skl_1",
      kind: "skill",
      name: "review",
      description: "Reviews text",
      labels: { latest: 3 },
    },
  ]);
  mocks.list.mockReset().mockResolvedValue([
    {
      id: "tbx_1",
      name: "search",
      description: "",
      publishedVersion: 2,
      yankedAt: null,
    },
  ]);
  mocks.version
    .mockReset()
    .mockResolvedValue({ spec: { sources: [{ type: "mcp" }] } });
  mocks.export.mockReset().mockResolvedValue(exported);
  mocks.download.mockReset();
});

async function choose() {
  fireEvent.click(await screen.findByRole("checkbox", { name: /review/ }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "search" }));
}

it("exports what is chosen, shows what was left out and downloads the zip", async () => {
  render(<PluginExportPage />);
  await choose();
  fireEvent.change(screen.getByRole("textbox", { name: /Plugin name/ }), {
    target: { value: "demo" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Build package" }));

  expect(await screen.findByText("Included (1)")).toBeVisible();
  expect(screen.getByText("Part: headers.Authorization")).toBeVisible();
  expect(screen.getByText("It is or contains a secret.")).toBeVisible();
  expect(mocks.export).toHaveBeenCalledWith({
    name: "demo",
    items: [{ id: "skl_1" }, { id: "tbx_1" }],
  });

  fireEvent.click(screen.getByRole("button", { name: "Download zip" }));
  await vi.waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(expect.any(Blob), "demo.zip"),
  );
});

it("refuses a name the contract refuses and offers no empty download", async () => {
  mocks.export.mockResolvedValue({ ...exported, included: [] });
  render(<PluginExportPage />);
  await choose();
  const name = screen.getByRole("textbox", { name: /Plugin name/ });
  fireEvent.change(name, { target: { value: "No Spaces" } });
  fireEvent.click(screen.getByRole("button", { name: "Build package" }));
  expect(mocks.export).not.toHaveBeenCalled();
  expect(name).toBeInvalid();

  fireEvent.change(name, { target: { value: "demo" } });
  fireEvent.click(screen.getByRole("button", { name: "Build package" }));
  expect(await screen.findByText(/there is nothing to download/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Download zip" })).toBeNull();
});
