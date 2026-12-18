import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ProvidersPage } from "./providers-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    provider: {
      list: (...args: unknown[]) => mocks.list(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const PROVIDER_ID = "prv_01900000-0000-7000-8000-000000000001";
const CONTRIBUTOR_ID = "usr_01900000-0000-7000-8000-000000000002";

const contributor = {
  id: CONTRIBUTOR_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const openai = {
  id: PROVIDER_ID,
  name: "OpenAI",
  models: ["gpt-4.1-mini", "gpt-4.1"],
  baseUrl: "https://api.openai.com/v1",
  createdAt: STAMP,
  updatedAt: STAMP,
};

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.remove.mockReset();
});

afterEach(() => clearClientCache());

function addTag(input: HTMLElement, value: string) {
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
}

it("lists provider metadata only and never renders an API key", async () => {
  mocks.list.mockResolvedValue([{ ...openai, apiKey: "sk-must-not-render" }]);
  render(<ProvidersPage />);

  expect(
    await screen.findByRole("cell", { name: "OpenAI" }),
  ).toBeInTheDocument();
  expect(screen.getByText("gpt-4.1-mini")).toBeInTheDocument();
  expect(screen.getByText("Default")).toBeInTheDocument();
  expect(screen.getByText("gpt-4.1")).toBeInTheDocument();
  expect(screen.getByText("https://api.openai.com/v1")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Edit OpenAI" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Delete OpenAI" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/sk-must-not-render/)).toBeNull();
  expect(document.querySelectorAll("time")).toHaveLength(2);
});

it("shows the default endpoint when a provider has no base URL", async () => {
  mocks.list.mockResolvedValue([
    {
      id: PROVIDER_ID,
      name: "Local",
      models: ["llama-3"],
      createdAt: STAMP,
      updatedAt: STAMP,
    },
  ]);
  render(<ProvidersPage />);

  expect(
    await screen.findByRole("cell", { name: "Local" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Default endpoint")).toBeInTheDocument();
  expect(screen.getByText("llama-3")).toBeInTheDocument();
  expect(screen.getByText("Default")).toBeInTheDocument();
});

it("refuses contributors with the AdminOnly message and no provider request", () => {
  render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <AdminOnly>
        <ProvidersPage />
      </AdminOnly>
    </AuthProvider>,
  );

  expect(screen.getByText("Admin role required")).toBeInTheDocument();
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Providers" })).toBeNull();
  expect(mocks.list).not.toHaveBeenCalled();
});

it("validates create fields and creates a multi-model provider", async () => {
  const created = {
    ...openai,
    id: "prv_01900000-0000-7000-8000-000000000002",
    name: "Anthropic",
    models: ["claude-sonnet", "claude-haiku"],
    baseUrl: "https://api.anthropic.com/v1",
  };
  mocks.list.mockResolvedValueOnce([]).mockResolvedValueOnce([created]);
  mocks.create.mockResolvedValue(created);
  render(<ProvidersPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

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
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      name: "Anthropic",
      models: ["claude-sonnet", "claude-haiku"],
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant-valid-secret",
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Added provider Anthropic.",
    ),
  );
  expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/^API key/) as HTMLInputElement).value).toBe(
    "",
  );
  expect(screen.queryByDisplayValue("sk-ant-valid-secret")).toBeNull();
  expect(screen.queryByText("sk-ant-valid-secret")).toBeNull();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByRole("cell", { name: "Anthropic" }),
  ).toBeInTheDocument();
});

it("never prefills an API key when editing and omits a blank key on update", async () => {
  const renamed = { ...openai, name: "OpenAI Renamed" };
  mocks.list
    .mockResolvedValueOnce([{ ...openai, apiKey: "sk-stored-secret" }])
    .mockResolvedValueOnce([renamed]);
  mocks.update.mockResolvedValue(renamed);
  render(<ProvidersPage />);
  await screen.findByRole("cell", { name: "OpenAI" });

  fireEvent.click(screen.getByRole("button", { name: "Edit OpenAI" }));
  expect(screen.getByText("Edit model provider")).toBeInTheDocument();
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
    models: ["gpt-4.1-mini", "gpt-4.1"],
    baseUrl: "https://api.openai.com/v1",
  });
  expect(payload).not.toHaveProperty("apiKey");
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Updated provider OpenAI Renamed.",
    ),
  );
  expect((screen.getByLabelText(/^API key/) as HTMLInputElement).value).toBe(
    "",
  );
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(
    await screen.findByRole("cell", { name: "OpenAI Renamed" }),
  ).toBeInTheDocument();
});

it("maps a delete refusal while an agent selects the provider", async () => {
  mocks.list.mockResolvedValue([openai]);
  mocks.remove.mockRejectedValueOnce(
    Object.assign(new Error("id: Used by agents: Orders"), { status: 400 }),
  );
  render(<ProvidersPage />);
  await screen.findByRole("cell", { name: "OpenAI" });

  fireEvent.click(screen.getByRole("button", { name: "Delete OpenAI" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Delete provider",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete provider" }),
  );

  expect(
    await within(dialog).findByText("id: Used by agents: Orders"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("dialog", { name: "Delete provider" }),
  ).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledTimes(1);
});

it("deletes a provider through the confirmation and reloads the list", async () => {
  const other = {
    ...openai,
    id: "prv_01900000-0000-7000-8000-000000000002",
    name: "Anthropic",
    models: ["claude-sonnet"],
  };
  mocks.list
    .mockResolvedValueOnce([openai, other])
    .mockResolvedValueOnce([other]);
  mocks.remove.mockResolvedValue(undefined);
  render(<ProvidersPage />);
  await screen.findByRole("cell", { name: "OpenAI" });

  fireEvent.click(screen.getByRole("button", { name: "Delete OpenAI" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Delete provider",
  });
  expect(dialog).toHaveTextContent("Delete OpenAI?");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete provider" }),
  );

  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(PROVIDER_ID));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Deleted provider OpenAI.",
  );
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(
      screen.queryByRole("cell", { name: "OpenAI" }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("cell", { name: "Anthropic" })).toBeInTheDocument();
});

it("shows a conflict on update with a reload action", async () => {
  mocks.list.mockResolvedValue([openai]);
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
  render(<ProvidersPage />);
  await screen.findByRole("cell", { name: "OpenAI" });

  fireEvent.click(screen.getByRole("button", { name: "Edit OpenAI" }));
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "OpenAI Two" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save provider" }));

  expect(
    await screen.findByText(
      "The model provider changed in storage; reload and retry.",
    ),
  ).toBeInTheDocument();
  const reload = screen.getByRole("button", { name: "Reload providers" });
  fireEvent.click(reload);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
});
