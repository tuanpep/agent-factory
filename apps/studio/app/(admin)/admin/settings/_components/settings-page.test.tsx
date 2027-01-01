import { Settings } from "@xone/contracts/settings";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SettingsPage } from "./settings-page";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: {
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
    agent: { list: () => Promise.resolve([]) },
    secret: { list: () => Promise.resolve([]) },
    registry: { list: () => Promise.resolve([]) },
    provider: { list: () => Promise.resolve([]) },
  },
}));

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
  mocks.update.mockReset();
});

it("warns when stored settings still allow every tool by wildcard", async () => {
  mocks.get.mockResolvedValue(
    Settings.Info.parse({
      permission: { "*": "allow", write_file: "ask" },
    }),
  );
  render(<SettingsPage />);

  expect(
    await screen.findByText("Stored permissions allow every tool"),
  ).toBeInTheDocument();
});

it("does not warn for the fail-closed default", async () => {
  mocks.get.mockResolvedValue(Settings.Info.parse({}));
  render(<SettingsPage />);

  expect(await screen.findByText("Sign-in providers")).toBeInTheDocument();
  expect(screen.queryByText("Stored permissions allow every tool")).toBeNull();
});

it("saves the telemetry content setting, off by default", async () => {
  const settings = { ...Settings.Info.parse({}), revision: 3 };
  mocks.get.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  render(<SettingsPage />);

  const toggle = await screen.findByRole("switch", { name: /^Export content/ });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        revision: 3,
        telemetry: { exportContent: true },
      }),
    ),
  );
});

it("saves a reranker only once it is turned on", async () => {
  const settings = { ...Settings.Info.parse({}), revision: 3 };
  mocks.get.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  render(<SettingsPage />);

  const toggle = await screen.findByRole("switch", { name: /^Rerank search/ });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  fireEvent.change(
    screen.getByRole("textbox", { name: /^Rerank endpoint URL/ }),
    { target: { value: "https://rerank.example.com/v1/rerank" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        knowledge: {
          context: true,
          reranker: {
            url: "https://rerank.example.com/v1/rerank",
            timeoutMs: 2000,
            candidates: 20,
          },
        },
      }),
    ),
  );
});

it("saves the run limits, an empty field as no limit", async () => {
  const settings = {
    ...Settings.Info.parse({ runLimits: { perUser: 2 } }),
    revision: 1,
  };
  mocks.get.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  render(<SettingsPage />);

  const perUser = await screen.findByRole("textbox", { name: "Per user" });
  expect(perUser).toHaveValue("2");
  fireEvent.change(perUser, { target: { value: "" } });
  fireEvent.change(
    screen.getByRole("textbox", { name: "All users together" }),
    { target: { value: "8" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ runLimits: { total: 8 } }),
    ),
  );
});

it("saves an approved processing location, observing by default", async () => {
  const settings = { ...Settings.Info.parse({}), revision: 3 };
  mocks.get.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  render(<SettingsPage />);

  fireEvent.click(await screen.findByRole("button", { name: "Add service" }));
  fireEvent.change(screen.getByRole("textbox", { name: /^Host/ }), {
    target: { value: "models.internal:8080" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /^Location/ }), {
    target: { value: "Vietnam" },
  });
  fireEvent.click(screen.getByRole("switch", { name: "Approved" }));
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        processing: {
          mode: "observe",
          services: [
            {
              host: "models.internal:8080",
              location: "Vietnam",
              approved: true,
            },
          ],
        },
      }),
    ),
  );
});

it("saves the sensitive data policy, observing by default", async () => {
  const settings = { ...Settings.Info.parse({}), revision: 3 };
  mocks.get.mockResolvedValue(settings);
  mocks.update.mockResolvedValue(settings);
  render(<SettingsPage />);

  fireEvent.click(await screen.findByRole("checkbox", { name: "IBAN" }));
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        sensitiveData: {
          mode: "observe",
          action: "redact",
          types: ["email", "phone", "card", "national_id"],
        },
      }),
    ),
  );
});
