import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { Keys } from "@/app/_lib/keys";
import { clearClientCache, resourceCache } from "@/app/_lib/use-request";
import { SecretsPage } from "./secrets-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    secret: {
      list: (...args: unknown[]) => mocks.list(...args),
      put: (...args: unknown[]) => mocks.put(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.put.mockReset();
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
    screen.getByRole("button", { name: "Delete ORDERS_TOKEN" }),
  ).toBeInTheDocument();
  const times = document.querySelectorAll("time");
  expect(times).toHaveLength(2);
  expect(times[0]).toHaveAttribute("datetime", STAMP);
});

it("saves a secret, clears the value and reloads metadata", async () => {
  const updated = "2026-02-02T00:00:00.000Z";
  mocks.list
    .mockResolvedValueOnce([{ name: "ORDERS_TOKEN", updatedAt: STAMP }])
    .mockResolvedValueOnce([{ name: "ORDERS_TOKEN", updatedAt: updated }]);
  mocks.put.mockResolvedValue({ name: "ORDERS_TOKEN", updatedAt: updated });
  render(<SecretsPage />);
  await screen.findByRole("cell", { name: "ORDERS_TOKEN" });

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "ORDERS_TOKEN" },
  });
  fireEvent.change(screen.getByLabelText(/^Value/), {
    target: { value: "secret-value-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save secret" }));

  await waitFor(() =>
    expect(mocks.put).toHaveBeenCalledWith("ORDERS_TOKEN", {
      value: "secret-value-123",
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Saved secret ORDERS_TOKEN.",
    ),
  );
  expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/^Value/) as HTMLInputElement).value).toBe("");
  expect(screen.queryByDisplayValue("secret-value-123")).toBeNull();
  expect(screen.queryByText("secret-value-123")).toBeNull();
  expect(
    JSON.stringify(resourceCache.snapshot(Keys.secret.list)),
  ).not.toContain("secret-value-123");
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(document.querySelector("time")).toHaveAttribute("datetime", updated),
  );
});

it("validates the secret form before calling the server", async () => {
  mocks.list.mockResolvedValue([]);
  render(<SecretsPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "bad-name" },
  });
  fireEvent.change(screen.getByLabelText(/^Value/), {
    target: { value: "short" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save secret" }));

  await waitFor(() =>
    expect(screen.getByLabelText(/^Name/)).toHaveAttribute(
      "aria-invalid",
      "true",
    ),
  );
  expect(screen.getByLabelText(/^Value/)).toHaveAttribute(
    "data-invalid",
    "true",
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Fix these issues");
  expect(mocks.put).not.toHaveBeenCalled();
});

it("clears the value on cancel without saving", async () => {
  mocks.list.mockResolvedValue([]);
  render(<SecretsPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "ORDERS_TOKEN" },
  });
  fireEvent.change(screen.getByLabelText(/^Value/), {
    target: { value: "secret-value-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/^Value/) as HTMLInputElement).value).toBe("");
  expect(screen.queryByDisplayValue("secret-value-123")).toBeNull();
  expect(mocks.put).not.toHaveBeenCalled();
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
