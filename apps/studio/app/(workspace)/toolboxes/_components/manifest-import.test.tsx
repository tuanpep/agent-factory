import type { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { ManifestImportModal } from "./manifest-import";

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

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const validManifest = {
  apiVersion: "xone.dev/toolbox/v1",
  name: "orders",
  prefix: "orders",
  sources: [{ type: "native", tools: ["get_current_time"] }],
};

function renderModal() {
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(
    <ManifestImportModal opened onClose={onClose} onImported={onImported} />,
  );
  return { onClose, onImported };
}

it("reports empty and invalid JSON in the manifest field without calling the server", async () => {
  const { onClose, onImported } = renderModal();
  const textarea = screen.getByLabelText(/Manifest JSON/);

  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect(
    await screen.findByRole("link", { name: "Manifest" }),
  ).toBeInTheDocument();
  expect(mocks.importManifest).not.toHaveBeenCalled();

  fireEvent.change(textarea, { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  expect((screen.getAllByText("Enter valid JSON.").length ?? 0) > 0).toBe(true);
  expect(mocks.importManifest).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(onImported).not.toHaveBeenCalled();
});

it("maps schema validation errors to field labels without calling the server", async () => {
  renderModal();
  fireEvent.change(screen.getByLabelText(/Manifest JSON/), {
    target: {
      value: JSON.stringify({
        apiVersion: "wrong",
        name: "Bad Name",
        prefix: "orders",
        extra: true,
      }),
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(
    await screen.findByRole("link", { name: "API version" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Name" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Extra" })).toBeInTheDocument();
  expect(mocks.importManifest).not.toHaveBeenCalled();
});

it("shows server failures and maps their field errors", async () => {
  mocks.importManifest.mockRejectedValueOnce(
    Object.assign(new Error("name: A toolbox named 'orders' already exists"), {
      status: 400,
      fields: [
        {
          path: ["name"],
          message: "A toolbox named 'orders' already exists",
        },
      ],
    }),
  );
  renderModal();
  fireEvent.change(screen.getByLabelText(/Manifest JSON/), {
    target: { value: JSON.stringify(validManifest) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import" }));

  expect(
    await screen.findByText("Could not import the manifest"),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Name" })).toBeInTheDocument();
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
    }),
  );
});

it("loads a JSON file, imports it and closes the dialog", async () => {
  const detail = { id: TOOLBOX_ID } as Toolbox.Detail;
  mocks.importManifest.mockResolvedValueOnce(detail);
  const { onClose, onImported } = renderModal();
  const textarea = screen.getByLabelText(/Manifest JSON/);

  const picker = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  expect(picker).toBeTruthy();
  expect(picker.accept).toContain(".json");
  const file = new File([JSON.stringify(validManifest)], "orders.json", {
    type: "application/json",
  });
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [file],
  });
  fireEvent.change(picker);
  await waitFor(() =>
    expect(textarea).toHaveValue(JSON.stringify(validManifest)),
  );

  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
  await waitFor(() => expect(mocks.importManifest).toHaveBeenCalledTimes(1));
  expect(mocks.importManifest).toHaveBeenCalledWith(
    expect.objectContaining({ name: "orders", prefix: "orders" }),
  );
  expect(onImported).toHaveBeenCalledWith(detail);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(textarea).toHaveValue("");
});
