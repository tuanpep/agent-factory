import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ProvidersPage } from "./providers-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    provider: {
      list: (...args: unknown[]) => mocks.list(...args),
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
  mocks.remove.mockReset();
});

afterEach(() => clearClientCache());

it("lists provider metadata only and never renders an API key", async () => {
  mocks.list.mockResolvedValue([{ ...openai, apiKey: "sk-must-not-render" }]);
  render(<ProvidersPage />);

  expect(await screen.findByRole("link", { name: "OpenAI" })).toHaveAttribute(
    "href",
    `/providers/${PROVIDER_ID}`,
  );
  expect(screen.getByText("gpt-4.1-mini")).toBeInTheDocument();
  expect(screen.getByText("Default")).toBeInTheDocument();
  expect(screen.getByText("gpt-4.1")).toBeInTheDocument();
  expect(screen.getByText("https://api.openai.com/v1")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Edit OpenAI" })).toHaveAttribute(
    "href",
    `/providers/${PROVIDER_ID}`,
  );
  expect(
    screen.getByRole("link", { name: "Add model provider" }),
  ).toHaveAttribute("href", "/providers/new");
  expect(
    screen.getByRole("button", { name: "Delete OpenAI" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/sk-must-not-render/)).toBeNull();
  expect(screen.queryByLabelText(/^API key/)).toBeNull();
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
    await screen.findByRole("link", { name: "Local" }),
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
  expect(screen.queryByRole("link", { name: "OpenAI" })).toBeNull();
  expect(mocks.list).not.toHaveBeenCalled();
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
