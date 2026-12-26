import { Client } from "@xone/contracts/client";
import type { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { RegistryManifestImportModal } from "./manifest-import";

const mocks = vi.hoisted(() => ({
  importManifest: vi.fn(),
}));

vi.mock("../_lib/manifest-api", () => ({
  manifestApi: {
    import: (...args: unknown[]) => mocks.importManifest(...args),
  },
}));

beforeEach(() => {
  mocks.importManifest.mockReset();
});

const ITEM_ID = "pol_01900000-0000-7000-8000-000000000010";
const validPolicyYaml = `apiVersion: xone.dev/policy/v1
name: safety
category: common
rules:
  read_file: allow
`;
const SKILL_MARKDOWN = `---
name: leave-policy
description: Answers leave questions.
metadata:
  category: hr
---
# Leave policy`;

function renderModal(defaultKind?: "skill" | "prompt" | "policy") {
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(
    <RegistryManifestImportModal
      opened
      onClose={onClose}
      onImported={onImported}
      defaultKind={defaultKind}
    />,
  );
  return { onClose, onImported };
}

it("reports an empty manifest and invalid JSON in the error list without calling the server", async () => {
  const { onClose, onImported } = renderModal("policy");
  const textarea = screen.getByLabelText("Manifest");

  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(
    await screen.findByRole("link", { name: "Manifest" }),
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("Paste a manifest or choose a file first.").length,
  ).toBeGreaterThan(0);

  fireEvent.change(textarea, { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(screen.getAllByText("Enter valid JSON.").length).toBeGreaterThan(0);
  expect(mocks.importManifest).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(onImported).not.toHaveBeenCalled();
});

it("maps schema validation issues to labelled paths without calling the server", async () => {
  renderModal("policy");
  fireEvent.change(screen.getByLabelText("Manifest"), {
    target: {
      value: JSON.stringify({
        apiVersion: "wrong",
        name: "Bad Name",
        category: "Bad Category",
        rules: {},
      }),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(
    await screen.findByRole("link", { name: "API version" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Name" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Category" })).toBeInTheDocument();
  expect(mocks.importManifest).not.toHaveBeenCalled();
});

it("shows server failures and maps their field errors to the error list", async () => {
  mocks.importManifest.mockRejectedValueOnce(
    new Client.Error(400, "name: A policy named 'safety' already exists", [
      { path: ["name"], message: "A policy named 'safety' already exists" },
    ]),
  );
  renderModal("policy");
  fireEvent.change(screen.getByLabelText("Manifest"), {
    target: { value: validPolicyYaml },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(
    await screen.findByText("Could not import the manifest"),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Name" })).toBeInTheDocument();
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "policy",
      manifest: expect.objectContaining({
        apiVersion: "xone.dev/policy/v1",
        name: "safety",
      }),
    }),
  );
});

it("loads a YAML file, imports it and closes the dialog", async () => {
  const item = { id: ITEM_ID } as Registry.Item;
  mocks.importManifest.mockResolvedValueOnce(item);
  const { onClose, onImported } = renderModal("prompt");
  const textarea = screen.getByLabelText("Manifest");

  const picker = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  expect(picker).toBeTruthy();
  expect(picker.accept).toContain(".yaml");
  const file = new File([validPolicyYaml], "rules.yaml", {
    type: "application/yaml",
  });
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [file],
  });
  fireEvent.change(picker);
  await waitFor(() => expect(textarea).toHaveValue(validPolicyYaml));

  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  await waitFor(() => expect(mocks.importManifest).toHaveBeenCalledTimes(1));
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "policy",
      manifest: expect.objectContaining({ name: "safety" }),
    }),
  );
  expect(onImported).toHaveBeenCalledWith(item);
  expect(onClose).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(textarea).toHaveValue(""));
});

it("imports a skill from SKILL.md Markdown with the selected kind", async () => {
  const item = {
    id: "skl_01900000-0000-7000-8000-000000000011",
  } as Registry.Item;
  mocks.importManifest.mockResolvedValueOnce(item);
  renderModal("skill");
  fireEvent.change(screen.getByLabelText("Manifest"), {
    target: { value: SKILL_MARKDOWN },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  await waitFor(() =>
    expect(mocks.importManifest).toHaveBeenCalledWith({
      kind: "skill",
      manifest: expect.objectContaining({
        name: "leave-policy",
        metadata: { category: "hr" },
        body: "# Leave policy",
        files: [],
      }),
    }),
  );
});
