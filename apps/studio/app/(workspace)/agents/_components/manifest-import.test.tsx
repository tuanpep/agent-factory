import { Client } from "@xone/contracts/client";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentManifestImportModal } from "./manifest-import";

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

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const validAgentYaml = `apiVersion: xone.dev/agent/v1
name: orders-agent
category: common
prompt: Answer orders.
`;

function renderModal() {
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(
    <AgentManifestImportModal
      opened
      onClose={onClose}
      onImported={onImported}
    />,
  );
  return { onClose, onImported };
}

it("reports an empty manifest and invalid JSON in the error list without calling the server", async () => {
  const { onClose, onImported } = renderModal();
  const textarea = screen.getByLabelText("Manifest YAML or JSON");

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
  renderModal();
  fireEvent.change(screen.getByLabelText("Manifest YAML or JSON"), {
    target: {
      value: JSON.stringify({
        apiVersion: "wrong",
        name: "Bad Name",
        category: "Bad Category",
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
    new Client.Error(400, "prompts.0: The prompt 'voice' does not exist", [
      { path: ["prompts", 0], message: "The prompt 'voice' does not exist" },
    ]),
  );
  renderModal();
  fireEvent.change(screen.getByLabelText("Manifest YAML or JSON"), {
    target: { value: validAgentYaml },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(
    await screen.findByText("Could not import the manifest"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Prompt blocks → #1" }),
  ).toBeInTheDocument();
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({
      apiVersion: "xone.dev/agent/v1",
      name: "orders-agent",
    }),
  );
});

it("loads a YAML file, imports it and closes the dialog", async () => {
  const agent = { id: AGENT_ID, name: "orders-agent" } as AgentSpec.Info;
  mocks.importManifest.mockResolvedValueOnce(agent);
  const { onClose, onImported } = renderModal();
  const textarea = screen.getByLabelText("Manifest YAML or JSON");

  const picker = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  expect(picker).toBeTruthy();
  expect(picker.accept).toContain(".yaml");
  const file = new File([validAgentYaml], "orders-agent.yaml", {
    type: "application/yaml",
  });
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [file],
  });
  fireEvent.change(picker);
  await waitFor(() => expect(textarea).toHaveValue(validAgentYaml));

  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  await waitFor(() => expect(mocks.importManifest).toHaveBeenCalledTimes(1));
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({
      apiVersion: "xone.dev/agent/v1",
      name: "orders-agent",
    }),
  );
  expect(onImported).toHaveBeenCalledWith(agent);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(textarea).toHaveValue("");
});
