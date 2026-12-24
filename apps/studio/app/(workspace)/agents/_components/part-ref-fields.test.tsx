import { AgentSpec } from "@xone/contracts/agent-spec";
import { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { AgentEditor } from "./agent-editor";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  registryGet: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: {
      create: vi.fn(),
      update: (...args: unknown[]) => mocks.update(...args),
      remove: vi.fn(),
      get: vi.fn(),
    },
    registry: {
      get: (...args: unknown[]) => mocks.registryGet(...args),
    },
    toolbox: { version: vi.fn(), list: vi.fn() },
    provider: { list: vi.fn() },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const PROMPT_ID = "prm_01900000-0000-7000-8000-000000000010";
const POLICY_ID = "pol_01900000-0000-7000-8000-000000000011";
const SKILL_ID = "skl_01900000-0000-7000-8000-000000000012";

const summaries = [
  Registry.Summary.parse({
    id: PROMPT_ID,
    kind: "prompt",
    name: "Base prompt",
    category: "common",
    description: "",
    updatedAt: STAMP,
  }),
  Registry.Summary.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "Safety",
    category: "common",
    description: "",
    updatedAt: STAMP,
  }),
  Registry.Summary.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "Search",
    category: "common",
    description: "",
    updatedAt: STAMP,
  }),
];

function promptItem(): Registry.Item {
  return Registry.Item.parse({
    id: PROMPT_ID,
    kind: "prompt",
    name: "base-prompt",
    description: "",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels: { production: 2, latest: 2 },
    spec: { body: "Be brief." },
  });
}

function policyItem(): Registry.Item {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "Safety",
    description: "",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels: { production: 2, latest: 4 },
    spec: { rules: { "*": "ask" }, noRemember: [] },
  });
}

function skillItem(): Registry.Item {
  return Registry.Item.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "Search",
    description: "",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels: { production: 3, latest: 3 },
    spec: { body: "Search.", files: [] },
  });
}

function spec(overrides: Record<string, unknown> = {}) {
  return AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "orders-agent",
    description: "",
    category: "common",
    prompts: [PROMPT_ID],
    skills: [{ skill: SKILL_ID, version: 1 }],
    policies: [{ policy: POLICY_ID, version: 1 }],
    mode: "primary",
    ...overrides,
  });
}

function renderEditor(overrides: Record<string, unknown> = {}) {
  return render(
    <AgentEditor
      detail={{ spec: spec(overrides), errors: [], revision: 1 }}
      items={summaries}
      agents={[]}
      toolboxes={[]}
      providers={[]}
    />,
  );
}

function json(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function draftFromBody(body: Record<string, unknown>): AgentSpec.Draft {
  return AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 2,
    hash: "b".repeat(64),
    spec: AgentSpec.Info.parse({ ...body, id: AGENT_ID }),
    errors: [],
    labels: { latest: 1, production: 1 },
    createdAt: STAMP,
    updatedAt: STAMP,
  });
}

function stubDraftSave() {
  const requests: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/draft`) &&
        init?.method === "PUT"
      ) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        requests.push(body);
        return json(draftFromBody(body));
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, requests };
}

// Optional Build sections start closed.
function openSections() {
  for (const name of [/^Tools/, /^Knowledge and skills/]) {
    fireEvent.click(screen.getByRole("button", { name }));
  }
}

beforeEach(() => {
  clearClientCache();
  mocks.update.mockReset();
  mocks.registryGet.mockReset().mockImplementation(async (id: string) => {
    if (id === PROMPT_ID) return promptItem();
    if (id === POLICY_ID) return policyItem();
    if (id === SKILL_ID) return skillItem();
    throw new Error(`Unexpected registry item ${id}`);
  });
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("shows resolution status for every part and switches between label and pin", async () => {
  const save = stubDraftSave();
  renderEditor();
  openSections();

  expect(
    await screen.findByText("follows production → v2"),
  ).toBeInTheDocument();
  expect(screen.getByText("pinned v1 · v2 available")).toBeInTheDocument();
  expect(screen.getByText("pinned v1 · v3 available")).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Pin Base prompt to version 2",
    }),
  );
  expect(screen.getByText("pinned v2")).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Make Safety follow production",
    }),
  );
  expect(screen.getAllByText("follows production → v2").length).toBeGreaterThan(
    0,
  );
  expect(screen.queryByText("pinned v1 · v2 available")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]).toMatchObject({
    prompts: [{ prompt: PROMPT_ID, version: 2 }],
    skills: [{ skill: SKILL_ID, version: 1 }],
    policies: [POLICY_ID],
  });
});

it("shows the changelog and diff before updating a pin", async () => {
  const saveRequests: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/draft`) &&
        init?.method === "PUT"
      ) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        saveRequests.push(body);
        return json(draftFromBody(body));
      }
      if (url.endsWith(`/api/registry/${SKILL_ID}/versions`)) {
        return json([
          {
            itemID: SKILL_ID,
            version: 1,
            hash: "a".repeat(64),
            changelog: "Initial",
            author: "alice",
            createdAt: STAMP,
          },
          {
            itemID: SKILL_ID,
            version: 2,
            hash: "b".repeat(64),
            changelog: "Fix lookup",
            author: "alice",
            createdAt: STAMP,
          },
          {
            itemID: SKILL_ID,
            version: 3,
            hash: "c".repeat(64),
            changelog: "Add citations",
            author: "bob",
            createdAt: STAMP,
          },
        ]);
      }
      if (url.endsWith(`/api/registry/${SKILL_ID}/versions/1/diff/3`)) {
        return json({
          fields: [{ path: "body", before: "Old body", after: "New body" }],
          files: [],
        });
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  renderEditor();
  openSections();

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Update pin for Search",
    }),
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Update pin for Search",
  });
  expect(await within(dialog).findByText("v2: Fix lookup")).toBeInTheDocument();
  expect(within(dialog).getByText("v3: Add citations")).toBeInTheDocument();
  expect(within(dialog).queryByText("v1: Initial")).toBeNull();
  expect(within(dialog).getByText("body")).toBeInTheDocument();
  expect(within(dialog).getByText("Old body")).toBeInTheDocument();
  expect(within(dialog).getByText("New body")).toBeInTheDocument();

  fireEvent.click(within(dialog).getByRole("button", { name: "Update pin" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Update pin for Search" }),
    ).toBeNull(),
  );
  expect(screen.getByText("pinned v3")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(saveRequests).toHaveLength(1));
  expect(saveRequests[0]).toMatchObject({
    skills: [{ skill: SKILL_ID, version: 3 }],
  });
});

const versions = [
  {
    itemID: SKILL_ID,
    version: 1,
    hash: "a".repeat(64),
    changelog: "Initial",
    author: "alice",
    createdAt: STAMP,
  },
  {
    itemID: SKILL_ID,
    version: 3,
    hash: "c".repeat(64),
    changelog: "Add citations",
    author: "bob",
    createdAt: STAMP,
  },
];

function errorJson(message: string): Response {
  return new Response(
    JSON.stringify({ error: { code: "internal", message } }),
    { status: 500, headers: { "Content-Type": "application/json" } },
  );
}

it("shows skill file changes in the update-pin diff even without field changes", async () => {
  const fileHash = "f".repeat(64);
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/registry/${SKILL_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/registry/${SKILL_ID}/versions/1/diff/3`)) {
      return json({
        fields: [],
        files: [{ name: "policy.pdf", before: null, after: fileHash }],
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  mocks.update.mockResolvedValue(spec());
  renderEditor();
  openSections();

  fireEvent.click(
    await screen.findByRole("button", {
      name: "Update pin for Search",
    }),
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Update pin for Search",
  });
  expect(
    await within(dialog).findByText("Skill file changes"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("policy.pdf")).toBeInTheDocument();
  expect(within(dialog).getByText(fileHash)).toBeInTheDocument();
  expect(within(dialog).getByText("Not set")).toBeInTheDocument();
  expect(
    within(dialog).queryByText("No differences between these versions."),
  ).toBeNull();
});

it.each([
  ["diff", "Diff unavailable"],
  ["versions", "Versions unavailable"],
] as const)(
  "blocks confirming an update when the %s request fails and retries",
  async (failing, message) => {
    let attempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/api/registry/${SKILL_ID}/versions`)) {
        if (failing === "versions") {
          attempts += 1;
          if (attempts === 1) return errorJson(message);
        }
        return json(versions);
      }
      if (url.endsWith(`/api/registry/${SKILL_ID}/versions/1/diff/3`)) {
        if (failing === "diff") {
          attempts += 1;
          if (attempts === 1) return errorJson(message);
        }
        return json({
          fields: [{ path: "body", before: "Old body", after: "New body" }],
          files: [],
        });
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    mocks.update.mockResolvedValue(spec());
    renderEditor();
    openSections();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Update pin for Search",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    const dialog = screen.getByRole("dialog", {
      name: "Update pin for Search",
    });
    expect(
      within(dialog).queryByRole("button", { name: "Update pin" }),
    ).toBeNull();
    expect(screen.getByText("pinned v1 · v3 available")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("New body")).toBeInTheDocument();
    const retried = screen.getByRole("dialog", {
      name: "Update pin for Search",
    });
    fireEvent.click(
      within(retried).getByRole("button", { name: "Update pin" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Update pin for Search" }),
      ).toBeNull(),
    );
    expect(screen.getByText("pinned v3")).toBeInTheDocument();
  },
);

it("pins a newly added policy to the production version", async () => {
  const save = stubDraftSave();
  renderEditor({ policies: [] });
  openSections();

  await screen.findByText("No policies selected.");
  fireEvent.click(screen.getByRole("combobox", { name: "Add policy" }));
  fireEvent.click(await screen.findByText("Safety"));
  expect(await screen.findByText("pinned v2")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]).toMatchObject({
    policies: [{ policy: POLICY_ID, version: 2 }],
  });
});
