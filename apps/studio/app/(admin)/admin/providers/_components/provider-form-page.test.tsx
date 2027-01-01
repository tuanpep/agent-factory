import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { ProviderCreatePage, ProviderEditPage } from "./provider-form-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    provider: {
      get: (...args: unknown[]) => mocks.get(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const PROVIDER_ID = "prv_01900000-0000-7000-8000-000000000001";

const openai = {
  id: PROVIDER_ID,
  name: "OpenAI",
  kind: "openai-compatible",
  models: ["gpt-4.1-mini", "gpt-4.1"],
  baseUrl: "https://api.openai.com/v1",
  createdAt: STAMP,
  updatedAt: STAMP,
  revision: 1,
};

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.push.mockReset();
});

afterEach(() => clearClientCache());

function addTag(input: HTMLElement, value: string) {
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
}

it("validates create fields and creates a multi-model provider", async () => {
  mocks.create.mockResolvedValue({
    ...openai,
    id: "prv_01900000-0000-7000-8000-000000000002",
    name: "Anthropic",
    models: ["claude-sonnet", "claude-haiku"],
    baseUrl: "https://api.anthropic.com/v1",
  });
  render(<ProviderCreatePage />);

  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));
  expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
  expect(mocks.create).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: " Anthropic " },
  });
  const models = screen.getByRole("combobox", { name: /^Models/ });
  addTag(models, "claude-sonnet");
  addTag(models, "claude-haiku");
  fireEvent.change(screen.getByLabelText(/^Base URL/), {
    target: { value: " https://api.anthropic.com/v1 " },
  });
  fireEvent.change(screen.getByLabelText(/^API key/), {
    target: { value: "sk-ant-valid-secret" },
  });
  fireEvent.click(screen.getByRole("combobox", { name: /^Provider kind/ }));
  fireEvent.click(await screen.findByText("Anthropic"));
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      name: "Anthropic",
      kind: "anthropic",
      models: ["claude-sonnet", "claude-haiku"],
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-valid-secret",
    }),
  );
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith("/admin/providers"),
  );
  expect(screen.queryByDisplayValue("sk-ant-valid-secret")).toBeNull();
});

it("never prefills an API key when editing and omits a blank key on update", async () => {
  mocks.get.mockResolvedValue({ ...openai, apiKey: "sk-stored-secret" });
  mocks.update.mockResolvedValue({ ...openai, name: "OpenAI Renamed" });
  render(<ProviderEditPage id={PROVIDER_ID} />);

  expect(
    await screen.findByRole("heading", { name: "OpenAI" }),
  ).toBeInTheDocument();
  const apiKey = screen.getByLabelText(/^API key/);
  expect((apiKey as HTMLInputElement).value).toBe("");
  expect(apiKey).toHaveAttribute(
    "placeholder",
    "Leave blank to keep stored key",
  );
  expect(screen.queryByDisplayValue("sk-stored-secret")).toBeNull();
  expect(screen.queryByText(/sk-stored-secret/)).toBeNull();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "OpenAI Renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  const [id, payload] = mocks.update.mock.calls[0] as [
    string,
    Record<string, unknown>,
  ];
  expect(id).toBe(PROVIDER_ID);
  expect(payload).toEqual({
    name: "OpenAI Renamed",
    kind: "openai-compatible",
    models: ["gpt-4.1-mini", "gpt-4.1"],
    baseUrl: "https://api.openai.com/v1",
    revision: 1,
  });
  expect(payload).not.toHaveProperty("apiKey");
});

it("shows a conflict on update with a reload action", async () => {
  mocks.get.mockResolvedValue(openai);
  mocks.update.mockRejectedValueOnce(
    Object.assign(
      new Error("The model provider changed in storage; reload and retry."),
      {
        status: 409,
        fields: [
          {
            path: ["revision"],
            message: "The model provider changed in storage; reload and retry.",
          },
        ],
      },
    ),
  );
  render(<ProviderEditPage id={PROVIDER_ID} />);
  await screen.findByRole("heading", { name: "OpenAI" });

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "OpenAI Two" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  expect(
    await screen.findAllByText(
      "The model provider changed in storage; reload and retry.",
    ),
  ).not.toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Reload providers" }));
  await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
});

it("shows not-found when the provider is missing", async () => {
  mocks.get.mockRejectedValueOnce(
    Object.assign(new Error("Not found"), { status: 404 }),
  );
  render(<ProviderEditPage id={PROVIDER_ID} />);

  expect(
    await screen.findByRole("heading", { name: "Provider not found" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Back to providers" }),
  ).toHaveAttribute("href", "/admin/providers");
});

it("lets an OpenAI-compatible provider choose the Responses API", async () => {
  mocks.get.mockResolvedValue(openai);
  mocks.update.mockResolvedValue({ ...openai, api: "responses" });
  render(<ProviderEditPage id={PROVIDER_ID} />);
  await screen.findByRole("heading", { name: "OpenAI" });

  fireEvent.click(screen.getByRole("combobox", { name: /^OpenAI API/ }));
  fireEvent.click(await screen.findByText("Responses"));
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      PROVIDER_ID,
      expect.objectContaining({ api: "responses" }),
    ),
  );
});
