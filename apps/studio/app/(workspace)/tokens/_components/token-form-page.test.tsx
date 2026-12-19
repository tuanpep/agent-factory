import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { TokenCreatePage } from "./token-form-page";

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push }),
}));

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    token: {
      create: (...args: unknown[]) => mocks.create(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";

beforeEach(() => {
  clearClientCache();
  navigation.push.mockReset();
  mocks.create.mockReset();
});

afterEach(() => {
  clearClientCache();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("creates a token, shows the raw value once and copies it", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  mocks.create.mockResolvedValue({
    id: "pat_01900000-0000-7000-8000-000000000001",
    name: "CI pipeline",
    scopes: ["read", "write"],
    expiresAt: "2026-04-01T00:00:00.000Z",
    createdAt: STAMP,
    lastUsedAt: null,
    token: "xone_pat_raw-secret-value",
  });
  render(<TokenCreatePage />);

  expect(screen.getByRole("checkbox", { name: "Read" })).toBeChecked();
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: " CI pipeline " },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Write" }));
  fireEvent.change(screen.getByLabelText(/Expires in days/), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create token" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      name: "CI pipeline",
      scopes: ["read", "write"],
      expiresInDays: 30,
    }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Token CI pipeline is ready.",
  );
  expect(screen.getByText("xone_pat_raw-secret-value")).toBeInTheDocument();
  expect(
    screen.getByText("Copy it now. You will not be able to see it again."),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith("xone_pat_raw-secret-value"),
  );
  expect(
    await screen.findByRole("button", { name: "Copied" }),
  ).toBeInTheDocument();
});

it("omits expiry when left blank and validates before calling the server", async () => {
  mocks.create.mockResolvedValue({
    id: "pat_01900000-0000-7000-8000-000000000001",
    name: "CI",
    scopes: ["read"],
    expiresAt: "2026-04-01T00:00:00.000Z",
    createdAt: STAMP,
    lastUsedAt: null,
    token: "xone_pat_raw",
  });
  render(<TokenCreatePage />);

  fireEvent.click(screen.getByRole("button", { name: "Create token" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Fix these issues"),
  );
  expect(mocks.create).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "CI" },
  });
  fireEvent.change(screen.getByLabelText(/Expires in days/), {
    target: { value: "366" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create token" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Expires in days"),
  );
  expect(mocks.create).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Expires in days/), {
    target: { value: "" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create token" }));
  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({ name: "CI", scopes: ["read"] }),
  );
});

it("maps a server refusal and stays on the form", async () => {
  mocks.create.mockRejectedValueOnce(
    new Error("Only an admin can grant the admin scope"),
  );
  render(<TokenCreatePage />);

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "CI" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: "Read" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Admin" }));
  fireEvent.click(screen.getByRole("button", { name: "Create token" }));

  expect(
    await screen.findByText("Only an admin can grant the admin scope"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Create token" }),
  ).toBeInTheDocument();
});

it("renders Vietnamese copy in the vi locale", () => {
  render(<TokenCreatePage />, { locale: "vi" });
  expect(
    screen.getByRole("heading", { level: 1, name: "Tạo token" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Tạo token" })).toBeInTheDocument();
});
