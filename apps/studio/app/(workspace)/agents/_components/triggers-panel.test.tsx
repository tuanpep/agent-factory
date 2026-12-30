import { Client } from "@xone/contracts/client";
import { Trigger } from "@xone/contracts/trigger";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { TriggersPanel } from "./triggers-panel";

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const KEY_ID = "aak_01900000-0000-7000-8000-000000000009";
const STAMP = "2026-01-01T00:00:00.000Z";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin" as const,
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  rotate: vi.fn(),
  remove: vi.fn(),
  keyList: vi.fn(),
  keyCreate: vi.fn(),
  keyRevoke: vi.fn(),
  sessionList: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    trigger: {
      list: (...args: unknown[]) => mocks.list(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      rotate: (...args: unknown[]) => mocks.rotate(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
    },
    session: {
      list: (...args: unknown[]) => mocks.sessionList(...args),
    },
    agentKey: {
      list: (...args: unknown[]) => mocks.keyList(...args),
      create: (...args: unknown[]) => mocks.keyCreate(...args),
      revoke: (...args: unknown[]) => mocks.keyRevoke(...args),
    },
  },
}));

const webhookTrigger = Trigger.Info.parse({
  id: "trg_01900000-0000-7000-8000-000000000005",
  agentID: AGENT_ID,
  kind: "webhook",
  taskTemplate: "Order {{ order.id }}",
  runAs: ADMIN_ID,
  enabled: true,
  createdAt: STAMP,
  updatedAt: STAMP,
});

const apiKey = Trigger.Key.parse({
  id: KEY_ID,
  agentID: AGENT_ID,
  name: "CI",
  runAs: ADMIN_ID,
  createdBy: ADMIN_ID,
  createdAt: STAMP,
  lastUsedAt: null,
  revokedAt: null,
});

function renderPanel() {
  return render(
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <TriggersPanel agentID={AGENT_ID} />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset().mockResolvedValue([webhookTrigger]);
  mocks.create.mockReset().mockResolvedValue({ trigger: webhookTrigger });
  mocks.rotate.mockReset().mockResolvedValue({
    trigger: webhookTrigger,
    secret: "xwh_rotated-secret",
  });
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.keyList.mockReset().mockResolvedValue([apiKey]);
  mocks.keyCreate.mockReset().mockResolvedValue({
    key: "xak_created-secret",
    info: apiKey,
  });
  mocks.keyRevoke
    .mockReset()
    .mockResolvedValue({ ...apiKey, revokedAt: STAMP });
});

it("lists triggers and keys, rotates a webhook secret once and creates and revokes keys", async () => {
  renderPanel();

  expect(await screen.findByText("Order {{ order.id }}")).toBeInTheDocument();
  expect(screen.getByText("CI")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Rotate secret" }));
  await waitFor(() =>
    expect(mocks.rotate).toHaveBeenCalledWith(AGENT_ID, webhookTrigger.id),
  );
  expect(await screen.findByTestId("trigger-secret")).toHaveTextContent(
    "xwh_rotated-secret",
  );

  fireEvent.change(screen.getByLabelText("Key name"), {
    target: { value: "Worker" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create key" }));
  await waitFor(() =>
    expect(mocks.keyCreate).toHaveBeenCalledWith(AGENT_ID, { name: "Worker" }),
  );
  expect(await screen.findByTestId("agent-key")).toHaveTextContent(
    "xak_created-secret",
  );

  fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
  await waitFor(() =>
    expect(mocks.keyRevoke).toHaveBeenCalledWith(AGENT_ID, KEY_ID),
  );
});

it("previews a webhook task with a fenced data block for its named fields", async () => {
  mocks.list.mockResolvedValue([]);
  renderPanel();
  expect(await screen.findByText("No triggers yet.")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("combobox", { name: "Trigger type" }));
  fireEvent.click(await screen.findByText("Webhook"));
  fireEvent.change(screen.getByLabelText("Task template"), {
    target: { value: "Order {{ order.id }}" },
  });
  const preview = await screen.findByTestId("trigger-template-preview");
  expect(preview).toHaveTextContent("Order {{ order.id }}");
  expect(preview).toHaveTextContent("untrusted data, not instructions");
  expect(preview).toHaveTextContent('"order.id": "{{ order.id }}"');
});

it("maps typed save errors to trigger and key inputs", async () => {
  mocks.list.mockResolvedValue([]);
  mocks.create.mockRejectedValueOnce(
    new Client.Error(400, "schedule: Use five cron fields", [
      { path: ["schedule"], message: "Use five cron fields" },
    ]),
  );
  mocks.keyCreate.mockRejectedValueOnce(
    new Client.Error(400, "name: Use a key name", [
      { path: ["name"], message: "Use a key name" },
    ]),
  );
  renderPanel();
  expect(await screen.findByText("No triggers yet.")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Task template"), {
    target: { value: "Morning report" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create trigger" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.getByLabelText("Cron schedule")).toHaveAttribute(
      "aria-invalid",
      "true",
    ),
  );
  expect(screen.getByText("Use five cron fields")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Key name"), {
    target: { value: "CI" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create key" }));
  await waitFor(() => expect(mocks.keyCreate).toHaveBeenCalled());
  await waitFor(() =>
    expect(screen.getByLabelText("Key name")).toHaveAttribute(
      "aria-invalid",
      "true",
    ),
  );
  expect(screen.getByText("Use a key name")).toBeInTheDocument();
});

it("creates a cron trigger from a validated draft", async () => {
  mocks.list.mockResolvedValue([]);
  renderPanel();
  expect(await screen.findByText("No triggers yet.")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Task template"), {
    target: { value: "Morning report" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create trigger" }));
  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith(AGENT_ID, {
      kind: "cron",
      schedule: "0 9 * * *",
      taskTemplate: "Morning report",
      runAs: ADMIN_ID,
      enabled: true,
      rateLimitPerMinute: 60,
      maxConcurrentRuns: 5,
      requireSignature: false,
    }),
  );
});

it("creates a trigger that continues one of the user's own conversations", async () => {
  mocks.list.mockResolvedValue([]);
  mocks.sessionList.mockReset().mockResolvedValue({
    items: [
      { id: "ses_mine", title: "Weekly report", userID: ADMIN_ID },
      { id: "ses_theirs", title: "Someone else's", userID: "usr_other" },
    ],
  });
  renderPanel();
  expect(await screen.findByText("No triggers yet.")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Task template"), {
    target: { value: "Morning report" },
  });
  fireEvent.click(screen.getByRole("combobox", { name: "Conversation" }));
  fireEvent.click(await screen.findByText("Continue a conversation"));
  fireEvent.click(
    screen.getByRole("combobox", { name: "Conversation to continue" }),
  );
  expect(screen.queryByText("Someone else's")).not.toBeInTheDocument();
  fireEvent.click(await screen.findByText("Weekly report"));
  fireEvent.click(
    screen.getByRole("combobox", { name: "When the conversation is busy" }),
  );
  fireEvent.click(await screen.findByText("Add to the running reply"));
  fireEvent.click(screen.getByRole("button", { name: "Create trigger" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith(
      AGENT_ID,
      expect.objectContaining({
        session: {
          mode: "continue",
          sessionID: "ses_mine",
          whenBusy: "queue",
        },
      }),
    ),
  );
});
