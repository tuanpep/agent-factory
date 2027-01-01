import { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { AgentEditor, type AgentDetail } from "./agent-editor";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  search: "",
  policy: vi.fn(),
  settings: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    retention: { memoryRule: () => new Promise(() => {}) },
    agent: {
      releasePolicy: () => mocks.policy(),
      draft: async () => ({ revision: 2, spec: {} }),
    },
    settings: { get: () => mocks.settings() },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const HASH = "a".repeat(64);

const spec = AgentSpec.Info.parse({ id: AGENT_ID, name: "orders-agent" });
const detail: AgentDetail = { spec, errors: [], revision: 2 };

const draft = (labels: Record<string, number>, hash = HASH) =>
  AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 2,
    hash,
    spec,
    errors: [],
    labels,
    createdAt: STAMP,
    updatedAt: STAMP,
  });

const version = (number: number) =>
  AgentSpec.VersionSummary.parse({
    agentID: AGENT_ID,
    version: number,
    hash: HASH,
    changelog: null,
    author: "system",
    createdAt: STAMP,
  });

const user = {
  id: "usr_01900000-0000-7000-8000-000000000001",
  email: "person@example.test",
  name: "Person",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function json(data: unknown) {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
}

/** Answers the draft, the versions and the promotion, and keeps what was posted. */
function stubAgent(record: AgentSpec.Draft, versions = [version(1)]) {
  const posted: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method && init.method !== "GET") {
        posted.push({ url, body: JSON.parse(String(init.body)) });
        return json({});
      }
      if (url.endsWith("/versions")) return json(versions);
      if (url.endsWith("/draft")) return json(record);
      throw new Error(`Unexpected fetch ${url}`);
    }),
  );
  return posted;
}

function renderWorkbench(
  record: AgentSpec.Draft,
  role: "admin" | "contributor" = "admin",
) {
  return render(
    <AuthProvider value={{ user: { ...user, role }, logout: vi.fn() }}>
      <AgentEditor
        detail={detail}
        draftRecord={record}
        items={[]}
        agents={[]}
        toolboxes={[]}
        providers={[]}
        readOnly={false}
      />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.search = "";
  mocks.policy.mockReset().mockResolvedValue({ policy: null });
  mocks.settings
    .mockReset()
    .mockResolvedValue({ registry: { autoPromote: false } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("offers to publish the next version when the draft has moved on", async () => {
  const record = draft({ latest: 1, production: 1 }, "b".repeat(64));
  stubAgent(record);
  renderWorkbench(record);

  fireEvent.click(await screen.findByRole("button", { name: "Publish v2" }));
  const dialog = await screen.findByRole("dialog", { name: "Publish v2" });
  expect(dialog).toHaveTextContent("It is not live until you make it live.");
});

it("says publishing goes live when new versions are promoted automatically", async () => {
  mocks.settings.mockResolvedValue({ registry: { autoPromote: true } });
  const record = draft({ latest: 1, production: 1 }, "b".repeat(64));
  stubAgent(record);
  renderWorkbench(record);

  expect(
    await screen.findByRole("button", { name: "Publish and make live" }),
  ).toBeInTheDocument();
});

it("makes the waiting version live from the one that was live", async () => {
  const record = draft({ latest: 2, production: 1 });
  const posted = stubAgent(record, [version(1), version(2)]);
  renderWorkbench(record);

  fireEvent.click(await screen.findByRole("button", { name: "Make v2 live" }));
  const dialog = await screen.findByRole("dialog", { name: "Make v2 live" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Make v2 live" }));

  await waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]!.url).toContain(`/api/agents/${AGENT_ID}/labels/production`);
  expect(posted[0]!.body).toMatchObject({ version: 2, expectedVersion: 1 });
});

it("sends a guarded production to the release check instead", async () => {
  mocks.policy.mockResolvedValue({ policy: { labels: ["production"] } });
  const record = draft({ latest: 2, production: 1 });
  stubAgent(record, [version(1), version(2)]);
  renderWorkbench(record);

  expect(
    await screen.findByRole("button", { name: "Check release" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Make v2 live" })).toBeNull();
});

it("leaves triggers and stored memories out for a contributor", () => {
  mocks.search = "tab=memory";
  const record = draft({ latest: 1, production: 1 });
  stubAgent(record);
  renderWorkbench(record, "contributor");

  // The old link lands on the memory settings in Build instead.
  expect(screen.getByRole("tab", { name: "Build" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("button", { name: /^Memory/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Operate" }));
  expect(screen.queryByRole("radio", { name: "Triggers" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Stored memories" })).toBeNull();
});

it.each([
  ["editor", "Build"],
  ["tests", "Test"],
  ["test", "Test"],
  ["scores", "Test"],
  ["versions", "Release"],
  ["changes", "Release"],
  ["triggers", "Operate"],
  ["memory", "Operate"],
  ["maintainers", "Settings"],
  ["effective", "Build"],
])("resolves the old ?tab=%s link", (value, tab) => {
  mocks.search = `tab=${value}`;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  renderWorkbench(draft({ latest: 1, production: 1 }));

  expect(
    screen.getByRole("tab", { name: new RegExp(`^${tab}`) }),
  ).toHaveAttribute("aria-selected", "true");
});
