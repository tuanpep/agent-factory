import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SecretsPage } from "./secrets-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    secret: {
      list: (...args: unknown[]) => mocks.list(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.remove.mockReset();
});

afterEach(() => clearClientCache());

it("lists secret metadata only", async () => {
  mocks.list.mockResolvedValue([
    { name: "ORDERS_TOKEN", updatedAt: STAMP },
    { name: "MAIL_KEY", updatedAt: STAMP },
  ]);
  render(<SecretsPage />);

  expect(
    await screen.findByRole("cell", { name: "ORDERS_TOKEN" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("cell", { name: "MAIL_KEY" })).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Add or update a secret" }),
  ).toHaveAttribute("href", "/secrets/new");
  expect(
    screen.getByRole("link", { name: "Replace ORDERS_TOKEN" }),
  ).toHaveAttribute("href", "/secrets/new?name=ORDERS_TOKEN");
  expect(
    screen.getByRole("button", { name: "Delete ORDERS_TOKEN" }),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/^Value/)).toBeNull();
  const times = document.querySelectorAll("time");
  expect(times).toHaveLength(2);
  expect(times[0]).toHaveAttribute("datetime", STAMP);
});

it("explains that secrets are referenced by name and shows the empty state", async () => {
  mocks.list.mockResolvedValue([]);
  render(<SecretsPage />);

  expect(await screen.findByText("No secrets stored.")).toBeInTheDocument();
  expect(
    screen.getByText(/MCP allowEnv entries reference secrets by name/),
  ).toBeInTheDocument();
});

it("shows a load failure and retries the metadata list", async () => {
  mocks.list
    .mockRejectedValueOnce(new Error("Server unavailable"))
    .mockResolvedValueOnce([{ name: "ORDERS_TOKEN", updatedAt: STAMP }]);
  render(<SecretsPage />);

  expect(await screen.findByText("Server unavailable")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(
    await screen.findByRole("cell", { name: "ORDERS_TOKEN" }),
  ).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledTimes(2);
});

it("deletes a secret through the confirmation and reloads metadata", async () => {
  const second = "2026-03-03T00:00:00.000Z";
  mocks.list
    .mockResolvedValueOnce([
      { name: "ORDERS_TOKEN", updatedAt: STAMP },
      { name: "MAIL_KEY", updatedAt: STAMP },
    ])
    .mockResolvedValueOnce([{ name: "MAIL_KEY", updatedAt: second }]);
  mocks.remove.mockResolvedValue(undefined);
  render(<SecretsPage />);
  await screen.findByRole("cell", { name: "ORDERS_TOKEN" });

  fireEvent.click(screen.getByRole("button", { name: "Delete ORDERS_TOKEN" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete secret" });
  expect(dialog).toHaveTextContent("Delete ORDERS_TOKEN?");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete secret" }),
  );

  await waitFor(() =>
    expect(mocks.remove).toHaveBeenCalledWith("ORDERS_TOKEN"),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Deleted secret ORDERS_TOKEN.",
  );
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(
      screen.queryByRole("cell", { name: "ORDERS_TOKEN" }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("cell", { name: "MAIL_KEY" })).toBeInTheDocument();
});

it("keeps the delete dialog open and reports a server failure", async () => {
  mocks.list.mockResolvedValue([{ name: "ORDERS_TOKEN", updatedAt: STAMP }]);
  mocks.remove.mockRejectedValueOnce(new Error("Could not remove secret"));
  render(<SecretsPage />);
  await screen.findByRole("cell", { name: "ORDERS_TOKEN" });

  fireEvent.click(screen.getByRole("button", { name: "Delete ORDERS_TOKEN" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete secret" });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete secret" }),
  );

  expect(
    await within(dialog).findByText("Could not remove secret"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("dialog", { name: "Delete secret" }),
  ).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledTimes(1);
});
