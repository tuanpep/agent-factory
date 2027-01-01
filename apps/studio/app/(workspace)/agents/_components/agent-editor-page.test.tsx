import { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { inWorkspace, VIEWER_HINT } from "@/test/workspace";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentEditPage, AgentNewPage } from "./agent-editor-page";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  specs: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  registry: vi.fn(),
  toolboxes: vi.fn(),
  providers: vi.fn(),
  record: vi.fn(),
  recordPeople: vi.fn(),
  settings: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    retention: { memoryRule: () => new Promise(() => {}) },
    agent: {
      specs: (...args: unknown[]) => mocks.specs(...args),
      list: () => mocks.list(),
      get: (...args: unknown[]) => mocks.get(...args),
      record: (...args: unknown[]) => mocks.record(...args),
      recordPeople: (...args: unknown[]) => mocks.recordPeople(...args),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    registry: { items: (...args: unknown[]) => mocks.registry(...args) },
    toolbox: { list: (...args: unknown[]) => mocks.toolboxes(...args) },
    provider: { list: (...args: unknown[]) => mocks.providers(...args) },
    settings: { get: (...args: unknown[]) => mocks.settings(...args) },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";

const contributor = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const detail = {
  spec: AgentSpec.Info.parse({ id: AGENT_ID, name: "orders-agent" }),
  errors: [] as AgentSpec.FieldError[],
  revision: 1,
};

const draftRecord = AgentSpec.Draft.parse({
  agentID: AGENT_ID,
  revision: 1,
  hash: "a".repeat(64),
  spec: detail.spec,
  errors: [],
  labels: { latest: 1, production: 1 },
  createdAt: STAMP,
  updatedAt: STAMP,
});

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function renderPage(page: ReactNode, user: typeof contributor | typeof admin) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>{page}</AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.push.mockReset();
  mocks.specs.mockReset().mockResolvedValue([]);
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.get.mockReset().mockResolvedValue(detail);
  mocks.registry.mockReset().mockResolvedValue([]);
  mocks.toolboxes.mockReset().mockResolvedValue([]);
  mocks.providers.mockReset().mockResolvedValue([]);
  mocks.record
    .mockReset()
    .mockRejectedValue(Object.assign(new Error("missing"), { status: 404 }));
  mocks.recordPeople.mockReset().mockResolvedValue([]);
  mocks.settings.mockReset().mockResolvedValue({
    governance: { mode: "observe" },
    registry: { autoPromote: false },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/draft`)) {
        return json(draftRecord);
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
        return json([
          AgentSpec.VersionSummary.parse({
            agentID: AGENT_ID,
            version: 1,
            hash: draftRecord.hash,
            changelog: null,
            author: "system",
            createdAt: STAMP,
          }),
        ]);
      }
      throw new Error(`Unexpected fetch ${url}`);
    }),
  );
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("keeps the create route admin-only", () => {
  renderPage(<AgentNewPage />, contributor);

  expect(screen.getByText("Admin role required")).toBeInTheDocument();
  expect(mocks.specs).not.toHaveBeenCalled();
  expect(mocks.registry).not.toHaveBeenCalled();
});

it("loads the create editor for admins", async () => {
  renderPage(<AgentNewPage />, admin);

  expect(
    await screen.findByRole("heading", { name: "New agent" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Create agent" }),
  ).toBeInTheDocument();
  expect(mocks.specs).toHaveBeenCalled();
  expect(mocks.registry).toHaveBeenCalledTimes(1);
  expect(mocks.list).not.toHaveBeenCalled();
});

it("renders the detail read-only for contributors", async () => {
  renderPage(<AgentEditPage id={AGENT_ID} />, contributor);

  expect((await screen.findAllByText("Read-only"))[0]).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Agent prompt" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(mocks.get).toHaveBeenCalledWith(AGENT_ID);
  expect(mocks.list).toHaveBeenCalled();
  expect(mocks.specs).not.toHaveBeenCalled();
});

it("shows a not-found state with a back link for a missing agent", async () => {
  mocks.get.mockRejectedValueOnce(
    new Client.Error(404, "No agent with that ID"),
  );
  renderPage(<AgentEditPage id={AGENT_ID} />, admin);

  expect(await screen.findByText("Agent not found")).toBeInTheDocument();
  const back = screen.getByRole("link", { name: "Back to agents" });
  expect(back).toHaveAttribute("href", "/agents");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("explains to a contributor that only maintainers can open an agent", async () => {
  mocks.get.mockRejectedValue(new Client.Error(403, "Not a maintainer"));
  renderPage(<AgentEditPage id={AGENT_ID} />, contributor);

  expect(
    await screen.findByText("Only maintainers can open this agent"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Not a maintainer")).toBeNull();
  expect(screen.getByRole("link", { name: "Back to agents" })).toHaveAttribute(
    "href",
    "/agents",
  );
});

it("shows a maintained agent read-only to a workspace viewer", async () => {
  mocks.get.mockResolvedValue({
    ...detail,
    maintainers: [{ id: ALICE_ID, name: "Alice" }],
  });
  renderPage(
    <AgentEditPage id={AGENT_ID} />,
    inWorkspace(contributor, "viewer"),
  );
  expect(await screen.findByText(VIEWER_HINT)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Agent prompt" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: /^Publish/ })).toBeNull();
});

it.each([
  ["builder", true],
  ["viewer", false],
] as const)(
  "lets a %s maintainer edit the agent with isolation %s",
  async (role, enforced) => {
    mocks.get.mockResolvedValue({
      ...detail,
      maintainers: [{ id: ALICE_ID, name: "Alice" }],
    });
    renderPage(
      <AgentEditPage id={AGENT_ID} />,
      inWorkspace(contributor, role, enforced),
    );
    expect(
      await screen.findByRole("textbox", { name: "Agent prompt" }),
    ).toBeEnabled();
    expect(screen.queryByText(VIEWER_HINT)).toBeNull();
  },
);
