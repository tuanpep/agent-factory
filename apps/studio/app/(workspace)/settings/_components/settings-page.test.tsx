import { AgentSpec } from "@xone/contracts/agent-spec";
import { Settings } from "@xone/contracts/settings";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { clearClientCache, useResource } from "@/app/_lib/use-request";
import { SettingsPage } from "./settings-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  specs: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: {
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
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

const SETTINGS = Settings.Info.parse({
  maxSteps: 7,
  defaultAgent: "orders-agent",
  maxTokens: 1024,
  compaction: { triggerTokens: 1000, keepRecent: 4 },
  toolOutputMaxChars: 2000,
  repeatLimit: 2,
  retry: { attempts: 2, baseMs: 100, maxMs: 500 },
  workspace: "data",
  artifactWrites: true,
  permission: { "*": "allow", write_file: { "reports/*": "ask" } },
  registry: { allowEnv: ["ORDERS_TOKEN"] },
  egress: { approvedInternalHosts: ["api.internal"] },
  recovery: { resume: false, maxResumes: 1, leaseSeconds: 15 },
  permissionTimeoutSeconds: 120,
});

const SPECS = [
  AgentSpec.Detail.parse({
    spec: {
      id: "agt_01900000-0000-7000-8000-000000000004",
      name: "orders-agent",
      mode: "primary",
    },
    errors: [],
  }),
  AgentSpec.Detail.parse({
    spec: {
      id: "agt_01900000-0000-7000-8000-000000000005",
      name: "billing-agent",
      mode: "primary",
    },
    errors: [],
  }),
  AgentSpec.Detail.parse({
    spec: {
      id: "agt_01900000-0000-7000-8000-000000000006",
      name: "helper",
      mode: "subagent",
    },
    errors: [],
  }),
];

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset().mockResolvedValue(SETTINGS);
  mocks.update.mockReset();
  mocks.specs.mockReset().mockResolvedValue(SPECS);
});

afterEach(() => clearClientCache());

function addTag(input: HTMLElement, value: string) {
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: "Enter" });
}

it("renders the loaded settings, default agent options and rules", async () => {
  render(<SettingsPage />);

  const maxSteps = await screen.findByLabelText(/^Max steps/);
  expect(maxSteps).toHaveValue("7");
  expect(screen.getByLabelText(/^Max tokens/)).toHaveValue("1024");
  expect(screen.getByRole("combobox", { name: "Default agent" })).toHaveValue(
    "orders-agent",
  );
  expect(screen.getByLabelText(/^Workspace folder/)).toHaveValue("data");
  expect(screen.getByText("ORDERS_TOKEN")).toBeInTheDocument();
  expect(screen.getByText("api.internal")).toBeInTheDocument();
  expect(screen.getByDisplayValue("*")).toBeInTheDocument();
  expect(screen.getByDisplayValue("write_file")).toBeInTheDocument();
  expect(screen.getByDisplayValue("reports/*")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Discard changes" }),
  ).toBeDisabled();

  fireEvent.click(screen.getByRole("combobox", { name: "Default agent" }));
  expect(await screen.findByText("billing-agent")).toBeInTheDocument();
  expect(screen.queryByText("helper")).not.toBeInTheDocument();
});

it("keeps the shared settings.info cache entry in Settings.Info shape", async () => {
  render(<SettingsPage />);
  await screen.findByLabelText(/^Max steps/);

  function AllowEnvProbe() {
    const settings = useResource<Settings.Info>("settings.info", () =>
      client.settings.get(),
    );
    return (
      <span data-testid="allow-env">
        {settings.data ? settings.data.registry.allowEnv.join(",") : "loading"}
      </span>
    );
  }

  render(<AllowEnvProbe />);
  expect(await screen.findByTestId("allow-env")).toHaveTextContent(
    "ORDERS_TOKEN",
  );
});

it("refuses contributors with the AdminOnly message and no settings request", () => {
  render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <AdminOnly>
        <SettingsPage />
      </AdminOnly>
    </AuthProvider>,
  );

  expect(screen.getByText("Admin role required")).toBeInTheDocument();
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Platform settings" }),
  ).toBeNull();
  expect(mocks.get).not.toHaveBeenCalled();
});

it("saves the complete Settings.Info body and reports the saved status", async () => {
  const saved = { ...SETTINGS, maxSteps: 12 };
  mocks.update.mockResolvedValue(saved);
  render(<SettingsPage />);
  const maxSteps = await screen.findByLabelText(/^Max steps/);

  fireEvent.change(maxSteps, { target: { value: "12" } });
  const save = screen.getByRole("button", { name: "Save settings" });
  expect(save).toBeEnabled();
  fireEvent.click(save);

  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  expect(mocks.update).toHaveBeenCalledWith(saved);
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Saved"),
  );
  expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
});

it("discards unsaved changes back to the saved baseline", async () => {
  render(<SettingsPage />);
  const maxSteps = await screen.findByLabelText(/^Max steps/);

  fireEvent.change(maxSteps, { target: { value: "12" } });
  fireEvent.change(screen.getByLabelText(/^Workspace folder/), {
    target: { value: "other" },
  });
  expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();

  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.getByLabelText(/^Max steps/)).toHaveValue("7");
  expect(screen.getByLabelText(/^Workspace folder/)).toHaveValue("data");
  expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
});

it("shows field issues and does not call update for an invalid draft", async () => {
  render(<SettingsPage />);
  const maxSteps = await screen.findByLabelText(/^Max steps/);
  const allowEnv = screen.getByRole("combobox", {
    name: /^Allowed environment names/,
  });

  fireEvent.change(maxSteps, { target: { value: "" } });
  addTag(allowEnv, "bad-name");
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Fix these issues");
  expect(
    within(alert).getByRole("link", { name: "Max steps" }),
  ).toBeInTheDocument();
  expect(
    within(alert).getByRole("link", {
      name: "Registry → Allowed environment names → #2",
    }),
  ).toBeInTheDocument();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("shows conflict guidance with the differing fields and reloads the server copy", async () => {
  const current = { ...SETTINGS, maxSteps: 11 };
  mocks.update.mockRejectedValueOnce(
    Object.assign(
      new Error("The platform settings changed in storage; reload and retry."),
      {
        status: 409,
        fields: [
          {
            path: ["revision"],
            message:
              "The platform settings changed in storage; reload and retry.",
          },
        ],
        current,
      },
    ),
  );
  render(<SettingsPage />);
  const maxSteps = await screen.findByLabelText(/^Max steps/);

  fireEvent.change(maxSteps, { target: { value: "12" } });
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

  const alerts = await screen.findAllByRole("alert");
  const alert = alerts.find((element) =>
    element.textContent?.includes("Platform settings changed elsewhere"),
  );
  expect(alert).toBeDefined();
  if (!alert) return;
  expect(alert).toHaveTextContent("Platform settings changed elsewhere");
  expect(alert).toHaveTextContent(
    "The platform settings changed in storage; reload and retry.",
  );
  expect(alert).toHaveTextContent(
    "Reload to see the latest settings before saving again. Reloading discards your unsaved changes.",
  );
  expect(alert).toHaveTextContent(
    "Your draft differs from the server copy in: Max steps",
  );
  expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Reload settings" }));
  await waitFor(() =>
    expect(screen.getByLabelText(/^Max steps/)).toHaveValue("11"),
  );
  expect(
    screen.queryByText("Platform settings changed elsewhere"),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
});
