import type { AgentPlugin } from "@xone/contracts/agent-plugin";
import { Client } from "@xone/contracts/client";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { render } from "@/test/render";
import { PluginImportPage } from "./plugin-import";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
}));

vi.mock("../_lib/plugin-zip", () => ({ readPluginZip: mocks.read }));
vi.mock("@/app/_lib/client", () => ({
  client: { plugin: { preview: mocks.preview, apply: mocks.apply } },
}));

const item = (
  input: Partial<AgentPlugin.Item> & Pick<AgentPlugin.Item, "name">,
): AgentPlugin.Item => ({
  key: `skill:${input.name}`,
  kind: "skill",
  path: `skills/${input.name}`,
  action: "create",
  ...input,
});

const preview: AgentPlugin.Preview = {
  plugin: { name: "demo", version: "1.0.0", source: "demo.zip" },
  items: [
    item({ name: "fresh" }),
    item({ name: "mine", action: "update", edited: true }),
    item({ name: "same", action: "unchanged" }),
    item({
      name: "api",
      key: "mcp:api",
      kind: "mcp",
      url: "https://mcp.example.com",
      secretHeaders: ["Authorization"],
    }),
    item({
      name: "PreToolUse",
      key: "hook:PreToolUse",
      kind: "hook",
      action: "skipped",
      reason: "code_not_run",
    }),
  ],
};

beforeEach(() => {
  mocks.read.mockReset().mockResolvedValue({ ok: true, files: [] });
  mocks.preview.mockReset().mockResolvedValue(preview);
  mocks.apply.mockReset();
});

function choose(label: string) {
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), {
    target: { files: [new File(["zip"], "demo.zip")] },
  });
}

it("leaves edited drafts unselected and applies what is chosen", async () => {
  mocks.apply.mockResolvedValue(preview);
  render(<PluginImportPage />);
  choose("Choose zip file");

  expect(await screen.findByRole("checkbox", { name: "fresh" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "mine" })).not.toBeChecked();
  expect(screen.getByText(/Add a secret for: Authorization/)).toBeVisible();
  expect(
    screen.getByText("Not imported: package code is not run."),
  ).toBeVisible();

  fireEvent.click(screen.getByRole("button", { name: "Apply (2 selected)" }));
  await screen.findByRole("status");
  expect(mocks.apply).toHaveBeenCalledWith({
    source: "demo.zip",
    files: [],
    items: ["skill:fresh", "skill:same", "mcp:api"],
  });
});

it("asks to apply again after a step-up refusal", async () => {
  mocks.apply.mockRejectedValue(new Client.Error(401, "Confirm it is you"));
  render(<PluginImportPage />);
  choose("Choose zip file");
  fireEvent.click(
    await screen.findByRole("button", { name: "Apply (2 selected)" }),
  );
  expect(
    await screen.findByText("Confirm your identity, then apply again."),
  ).toBeVisible();
});

it("shows why a zip is refused, in Vietnamese, without calling the server", async () => {
  mocks.read.mockResolvedValue({ ok: false, error: "link", path: "a" });
  render(<PluginImportPage />, { locale: "vi" });
  choose("Chọn tệp zip");
  expect(
    await screen.findByText("Tệp zip chứa liên kết hoặc tệp đặc biệt. (a)"),
  ).toBeVisible();
  expect(mocks.preview).not.toHaveBeenCalled();
});

it("names the list button and the draft link differently", async () => {
  mocks.apply.mockResolvedValue({
    ...preview,
    items: [item({ name: "fresh", applied: true, targetID: "reg_1" })],
  });
  render(<PluginImportPage />);
  choose("Choose zip file");
  fireEvent.click(
    await screen.findByRole("button", { name: "Apply (2 selected)" }),
  );
  expect(
    await screen.findByRole("link", { name: "Open draft" }),
  ).toHaveAttribute("href", "/registry/reg_1");
  expect(en.Registry.plugin.open).toBe("Import plugin");
});
