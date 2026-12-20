import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { SecretFormPage } from "./secret-form-page";

const navigation = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  put: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    secret: {
      list: (...args: unknown[]) => mocks.list(...args),
      put: (...args: unknown[]) => mocks.put(...args),
    },
  },
}));

beforeEach(() => {
  navigation.search = "";
  navigation.push.mockReset();
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.put.mockReset();
});

afterEach(() => {
  navigation.search = "";
});

it("saves a secret, clears the value and returns to the list", async () => {
  mocks.put.mockResolvedValue({
    name: "ORDERS_TOKEN",
    updatedAt: "2026-02-02T00:00:00.000Z",
  });
  render(<SecretFormPage />);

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
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/secrets"));
  expect(screen.queryByDisplayValue("secret-value-123")).toBeNull();
  expect(screen.queryByText("secret-value-123")).toBeNull();
});

it("validates the secret form before calling the server", async () => {
  render(<SecretFormPage />);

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
  render(<SecretFormPage />);

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "ORDERS_TOKEN" },
  });
  fireEvent.change(screen.getByLabelText(/^Value/), {
    target: { value: "secret-value-123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  expect(navigation.push).toHaveBeenCalledWith("/secrets");
  expect(screen.queryByDisplayValue("secret-value-123")).toBeNull();
  expect(mocks.put).not.toHaveBeenCalled();
});

it("prefills a locked name when replacing an existing secret", async () => {
  navigation.search = "name=ORDERS_TOKEN";
  mocks.list.mockResolvedValue([
    {
      name: "ORDERS_TOKEN",
      updatedAt: "2026-02-02T00:00:00.000Z",
      revision: 3,
    },
  ]);
  render(<SecretFormPage />);

  expect(
    await screen.findAllByRole("heading", { name: "Replace secret" }),
  ).not.toHaveLength(0);
  const name = screen.getByLabelText(/^Name/);
  expect((name as HTMLInputElement).value).toBe("ORDERS_TOKEN");
  expect(name).toBeDisabled();
});
