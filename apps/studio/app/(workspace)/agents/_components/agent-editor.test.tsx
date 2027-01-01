import { Agent } from "@xone/contracts/agent";
import { AgentSpec } from "@xone/contracts/agent-spec";
import { Provider } from "@xone/contracts/provider";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentEditor, type AgentDetail } from "./agent-editor";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  get: vi.fn(),
  toolboxVersion: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    retention: { memoryRule: () => new Promise(() => {}) },
    agent: {
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      get: (...args: unknown[]) => mocks.get(...args),
      // The test panel reads the saved draft: these tests show revision 3 or none.
      draft: async () => ({ revision: 3, spec: {} }),
    },
    toolbox: {
      version: (...args: unknown[]) => mocks.toolboxVersion(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const NEW_ID = "agt_01900000-0000-7000-8000-000000000021";
const PROMPT_ID = "prm_01900000-0000-7000-8000-000000000010";
const POLICY_ID = "pol_01900000-0000-7000-8000-000000000011";
const SKILL_ID = "skl_01900000-0000-7000-8000-000000000012";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000014";
const PROVIDER_ID = "prv_01900000-0000-7000-8000-000000000015";

const item = (input: Record<string, unknown>) =>
  Registry.Item.parse({
    category: "common",
    description: "",
    createdAt: STAMP,
    updatedAt: STAMP,
    ...input,
  });

const items = [
  item({
    id: PROMPT_ID,
    kind: "prompt",
    name: "base-prompt",
    spec: { body: "Be brief." },
  }),
  item({
    id: POLICY_ID,
    kind: "policy",
    name: "Safety",
    spec: { rules: { "*": "ask" }, noRemember: [] },
  }),
  item({
    id: SKILL_ID,
    kind: "skill",
    name: "Search",
    spec: { body: "Search.", files: [] },
  }),
];

const toolboxes = [
  Toolbox.Summary.parse({
    id: TOOLBOX_ID,
    name: "Orders",
    description: "",
    category: "common",
    prefix: "orders",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 2,
    publishedOperations: ["get_order"],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  }),
];

const providers = [
  Provider.Info.parse({
    id: PROVIDER_ID,
    name: "OpenAI",
    models: ["gpt-4.1", "gpt-4.1-mini"],
    createdAt: STAMP,
    updatedAt: STAMP,
  }),
];

function spec(name = "orders-agent") {
  return AgentSpec.Info.parse({
    id: AGENT_ID,
    name,
    description: "Orders helper",
    category: "travel",
    prompts: [PROMPT_ID],
    prompt: "Help with orders.",
    tools: [{ toolbox: TOOLBOX_ID, version: 2, tools: ["get_order"] }],
    skills: [SKILL_ID],
    policies: [POLICY_ID],
    permission: { "*": "ask", write_file: { "*.md": "allow" } },
    limits: { maxSteps: 8, budget: { maxTokens: 1200 } },
    mode: "primary",
    provider: PROVIDER_ID,
    model: "gpt-4.1",
  });
}

const effective = Agent.Effective.parse({
  model: "gpt-4.1",
  maxSteps: { value: 8, source: "agent" },
  runTokenBudget: { source: "unset" },
  completionTokenLimit: { value: 2048, source: "server" },
  tools: ["gh_read_file"],
  promptComponents: [
    { kind: "block", id: PROMPT_ID, name: "base-prompt" },
    { kind: "agent" },
    { kind: "skills" },
    { kind: "tools" },
  ],
  policies: ["Safety"],
  ownRules: true,
  ceiling: { source: "registry", name: "Ceiling policy" },
  riskSummary: {
    read: { allow: 1, ask: 0, deny: 0 },
    write: { allow: 0, ask: 1, deny: 0 },
    destructive: { allow: 0, ask: 0, deny: 1 },
  },
});

function detail(overrides: Partial<AgentDetail> = {}): AgentDetail {
  return {
    spec: spec(),
    errors: [],
    revision: 1,
    effective,
    ...overrides,
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function draftFromBody(
  body: Record<string, unknown>,
  revision: number,
  hash = "b".repeat(64),
): AgentSpec.Draft {
  return AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision,
    hash,
    spec: AgentSpec.Info.parse({ ...body, id: AGENT_ID }),
    errors: [],
    labels: { latest: 1, production: 1 },
    createdAt: STAMP,
    updatedAt: STAMP,
  });
}

function stubSaveDraft(
  response: (body: Record<string, unknown>) => AgentSpec.Draft | Response,
) {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/draft`) &&
        init?.method === "PUT"
      ) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        requests.push({ url, body });
        const result = response(body);
        return result instanceof Response ? result : json(result);
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
        return json([]);
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, requests };
}

function renderEditor(props: Partial<ComponentProps<typeof AgentEditor>> = {}) {
  return render(
    <AgentEditor
      items={items}
      agents={[]}
      toolboxes={toolboxes}
      providers={providers}
      {...props}
    />,
  );
}

const nameField = () => screen.getByRole("textbox", { name: /Name/ });

beforeEach(() => {
  mocks.search = "";
  mocks.push.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.get.mockReset();
  mocks.toolboxVersion.mockReset().mockResolvedValue(
    Toolbox.VersionDetail.parse({
      id: TOOLBOX_ID,
      version: 2,
      semver: "1.1.0",
      build: 2,
      status: "published",
      hash: "a".repeat(64),
      note: null,
      revertedFrom: null,
      deprecatedAt: null,
      yankedAt: null,
      createdAt: STAMP,
      publishedAt: STAMP,
      tools: [],
      tests: [],
      references: [],
      spec: {
        name: "orders",
        prefix: "orders",
        auth: [
          {
            id: "orders_key",
            type: "apiKey",
            in: "header",
            name: "X-Api-Key",
            hosts: ["api.orders.example.com"],
            scheme: "https",
          },
        ],
        sources: [{ type: "api", baseUrl: "https://orders.example/api" }],
      },
    }),
  );
});

it("saves per-scheme auth modes chosen for a pinned toolbox to the draft", async () => {
  const base = spec();
  const withToolbox = AgentSpec.Info.parse({
    ...base,
    tools: [{ toolbox: TOOLBOX_ID, version: 2, tools: [] }],
  });
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  renderEditor({
    detail: detail({ spec: withToolbox }),
    onReload: vi.fn(),
  });

  fireEvent.click(screen.getByRole("button", { name: /^Tools/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Orders v2/ }));
  const mode = await screen.findByRole("combobox", { name: "orders_key" });
  fireEvent.click(mode);
  fireEvent.click(screen.getByText("My access"));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]!.body).toMatchObject({
    tools: [
      { toolbox: TOOLBOX_ID, version: 2, auth: { orders_key: "per-user" } },
    ],
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("validates first, focuses the first issue and redirects after create", async () => {
  mocks.create.mockResolvedValue(
    AgentSpec.Info.parse({ id: NEW_ID, name: "created-agent" }),
  );
  renderEditor();

  fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
  expect(mocks.create).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Fix these issues");
  await waitFor(() => expect(nameField()).toHaveFocus());

  fireEvent.change(nameField(), { target: { value: "created-agent" } });
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Create agent" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  expect(mocks.create.mock.calls[0]![0]).toMatchObject({
    name: "created-agent",
    category: "common",
  });
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith(`/agents/${NEW_ID}`),
  );
});

it("saves an admin edit to the draft, updates the baseline and reports Saved", async () => {
  mocks.search = "tab=maintainers";
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  renderEditor({ detail: detail(), onReload: vi.fn() });

  const input = nameField();
  expect(input).toHaveValue("orders-agent");
  fireEvent.change(input, { target: { value: "renamed-agent" } });
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]!.url).toBe(`/api/agents/${AGENT_ID}/draft`);
  expect(save.requests[0]!.body).toMatchObject({
    name: "renamed-agent",
  });
  await screen.findByText("Saved");
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(nameField()).toHaveValue("renamed-agent");
});

it("saves and clears the generated filename template without changing declared outputs", async () => {
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  const files = [{ name: "report.csv", required: true }];
  renderEditor({
    detail: detail({ spec: { ...spec(), io: { output: { files } } } }),
  });
  fireEvent.click(screen.getByRole("button", { name: /^Inputs and outputs/ }));
  const input = screen.getByRole("textbox", {
    name: "Generated filename template",
  });
  const clickSave = () =>
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  fireEvent.change(input, { target: { value: "report-{index}" } });
  clickSave();
  expect(input).toHaveFocus();
  expect(save.requests).toHaveLength(0);

  const filenameTemplate = "report-{runId}-{index}";
  fireEvent.change(input, { target: { value: filenameTemplate } });
  clickSave();
  await screen.findByText("Saved");
  expect(input).toHaveValue(filenameTemplate);
  expect(save.requests[0]?.body.io).toEqual({
    output: { files, filenameTemplate },
  });

  fireEvent.change(input, { target: { value: "" } });
  clickSave();
  await screen.findByText("Saved");
  expect(save.requests[1]?.body.io).toEqual({ output: { files } });
});

it("shows version tabs for saved agents and keeps the changelog out of draft saves", async () => {
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  renderEditor({ detail: detail(), onReload: vi.fn() });

  for (const name of ["Build", "Test", "Release", "Operate", "Settings"]) {
    expect(screen.getByRole("tab", { name })).toBeInTheDocument();
  }
  expect(screen.getAllByRole("tab")).toHaveLength(5);
  expect(screen.queryByLabelText("Changelog (optional)")).toBeNull();

  fireEvent.change(screen.getByRole("textbox", { name: "Agent prompt" }), {
    target: { value: "Be brief" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]!.body).not.toHaveProperty("changelog");
});

it("asks a new agent for its name, instructions and model only", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  renderEditor();

  expect(screen.queryByRole("tab")).toBeNull();
  expect(nameField()).toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Agent prompt" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Model provider" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add fallback" })).toBeNull();
  expect(screen.queryByLabelText("Changelog (optional)")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("renders read-only contributor view without save or delete actions", () => {
  mocks.search = "tab=maintainers";
  renderEditor({ detail: detail(), readOnly: true });

  expect(screen.getAllByText("Read-only")[0]).toBeInTheDocument();
  expect(
    screen.getByText("Only administrators can create, edit or delete agents."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  expect(
    screen.queryByRole("menuitem", { name: "Delete", hidden: true }),
  ).toBeNull();
  expect(nameField()).toBeDisabled();
});

it("shows compile errors above the tabs and saved effective configuration in its tab", () => {
  mocks.search = "tab=effective";
  renderEditor({
    detail: detail({
      errors: [{ path: ["subagents", 0], message: "Subagent 'x' cannot run" }],
    }),
  });

  expect(screen.getByText("This agent cannot run")).toBeInTheDocument();
  expect(
    screen.getByText(/Subagents → #1: Subagent 'x' cannot run/),
  ).toBeInTheDocument();
  // The old ?tab=effective link lands on Build, with "What will run" selected.
  expect(screen.getByRole("tab", { name: /^Build/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("radio", { name: "What will run" })).toBeChecked();
  expect(
    screen.getByText(
      "Resolved from the saved agent. Unsaved edits are not included.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("Model: gpt-4.1")).toBeInTheDocument();
  expect(screen.getByText("Step limit: 8 (Saved agent)")).toBeInTheDocument();
  expect(screen.getByText("Run token budget: not set")).toBeInTheDocument();
  expect(
    screen.getByText(
      "Completion token limit per model call: 2,048 (Server settings)",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("Resolved tools: gh_read_file")).toBeInTheDocument();
  expect(screen.getByText("Prompt block: base-prompt")).toBeInTheDocument();
  expect(
    screen.getByText("Policy sources, in order: Safety, Agent’s own rules"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Policy ceiling: Ceiling policy"),
  ).toBeInTheDocument();
  expect(screen.getByText("Effective risk summary")).toBeInTheDocument();
  expect(
    screen.getByText("Read tools: 1 (1 allow, 0 ask, 0 deny)"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Write tools: 1 (0 allow, 1 ask, 0 deny)"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Destructive tools: 1 (0 allow, 0 ask, 1 deny)"),
  ).toBeInTheDocument();
});

function conflictDraft(name: string): AgentSpec.Draft {
  return AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 2,
    hash: "c".repeat(64),
    spec: spec(name),
    errors: [],
    labels: { latest: 1, production: 1 },
    createdAt: STAMP,
    updatedAt: STAMP,
  });
}

function conflictResponse(current: AgentSpec.Draft): Response {
  return json(
    {
      error: {
        code: "conflict",
        message: "The agent changed in storage; reload and retry.",
        fields: [{ path: ["revision"], message: "changed" }],
        current,
      },
    },
    409,
  );
}

it("shows a conflict notice and reloads the current server state after confirmation", async () => {
  mocks.search = "tab=maintainers";
  const current = conflictDraft("server-name");
  const save = stubSaveDraft(() => conflictResponse(current));
  const onReload = vi.fn();
  renderEditor({ detail: detail(), onReload });

  fireEvent.change(nameField(), { target: { value: "mine" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  expect(
    await screen.findByText(
      "This agent changed on the server. Reload the latest saved version before saving again. Your unsaved edits will be replaced.",
    ),
  ).toBeInTheDocument();
  expect(nameField()).toHaveValue("mine");
  expect(save.requests).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Reload the latest saved agent?",
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));

  await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(nameField()).toHaveValue("server-name"));
  expect(
    screen.queryByText(
      "This agent changed on the server. Reload the latest saved version before saving again. Your unsaved edits will be replaced.",
    ),
  ).toBeNull();
});

it("blocks Save and Ctrl+S after a 409 until the conflict is reloaded", async () => {
  mocks.search = "tab=maintainers";
  let attempts = 0;
  const current = conflictDraft("server-name");
  const save = stubSaveDraft((body) => {
    attempts += 1;
    return attempts === 1 ? conflictResponse(current) : draftFromBody(body, 3);
  });
  const onReload = vi.fn();
  renderEditor({ detail: detail(), onReload });

  fireEvent.change(nameField(), { target: { value: "mine" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await screen.findByText(
    "This agent changed on the server. Reload the latest saved version before saving again. Your unsaved edits will be replaced.",
  );
  expect(save.requests).toHaveLength(1);

  const saveButton = screen.getByRole("button", { name: "Save draft" });
  expect(saveButton).toBeDisabled();
  fireEvent.click(saveButton);
  const form = nameField().closest("form");
  expect(form).not.toBeNull();
  fireEvent.keyDown(form!, { key: "s", ctrlKey: true });
  fireEvent.keyDown(form!, { key: "s", metaKey: true });
  expect(save.requests).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Reload the latest saved agent?",
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));
  await waitFor(() => expect(nameField()).toHaveValue("server-name"));
  // The next edit can be saved again.
  fireEvent.change(nameField(), { target: { value: "again" } });
  expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  expect(save.requests).toHaveLength(1);
});

it("marks unpublished draft changes and sends the draft revision on save", async () => {
  mocks.search = "tab=maintainers";
  const draftRecord = AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 4,
    hash: "d".repeat(64),
    spec: spec("orders-agent"),
    errors: [],
    labels: { latest: 1, production: 1 },
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
        return json([
          AgentSpec.VersionSummary.parse({
            agentID: AGENT_ID,
            version: 1,
            hash: "a".repeat(64),
            changelog: null,
            author: "system",
            createdAt: STAMP,
          }),
        ]);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/draft`) &&
        init?.method === "PUT"
      ) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return json(draftFromBody(body, 5, "e".repeat(64)));
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  renderEditor({ detail: detail(), draftRecord, onReload: vi.fn() });

  expect(
    await screen.findByRole("button", { name: /^Publish/ }),
  ).toBeInTheDocument();
  expect(screen.getByText(/draft has changes/)).toBeInTheDocument();
  fireEvent.change(nameField(), { target: { value: "renamed-agent" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => {
    const put = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "PUT",
    );
    expect(put).toBeDefined();
    expect(JSON.parse(String((put![1] as RequestInit).body))).toMatchObject({
      name: "renamed-agent",
      expectedRevision: 4,
    });
  });
});

it("exports the draft manifest, including for read-only contributors", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/export`)) {
      return new Response("apiVersion: xone.dev/agent/v1\n", {
        status: 200,
        headers: {
          "Content-Type": "application/yaml",
          "Content-Disposition": 'attachment; filename="orders-agent.yaml"',
        },
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  const createObjectURL = vi.fn(() => "blob:manifest");
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: revokeObjectURL,
  });
  let clicked: { href: string; download: string } | undefined;
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      clicked = { href: this.href, download: this.download };
    });

  renderEditor({ detail: detail(), readOnly: true });
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Export manifest" }),
  );

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(`/api/agents/${AGENT_ID}/export`, {
      method: "GET",
      headers: { Accept: "*/*" },
    }),
  );
  expect(clicked).toEqual({
    href: "blob:manifest",
    download: "orders-agent.yaml",
  });
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:manifest");
  click.mockRestore();
});

it("shows an agent draft export failure alert", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "not_found", message: "No agent with that ID" },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
    ),
  );
  renderEditor({ detail: detail() });
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "Export manifest" }),
  );
  expect(
    await screen.findByText("Could not export the manifest"),
  ).toBeInTheDocument();
  expect(screen.getByText("No agent with that ID")).toBeInTheDocument();
});

it("saves a display-name edit of a legacy agent without adding output defaults", async () => {
  mocks.search = "tab=maintainers";
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  const io = {
    output: {
      schema: {
        type: "object",
        properties: { lines: { type: "array" }, amount: { type: "number" } },
      },
      files: [{ name: "review.md" }],
    },
  };
  const stored = AgentSpec.Info.parse({ ...spec(), io });
  renderEditor({ detail: detail({ spec: stored }) });
  // Settings holds the name; the output declarations stay in Build.

  fireEvent.change(nameField(), { target: { value: "renamed-agent" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(save.requests).toHaveLength(1));
  const { id: _, ...rest } = stored;
  expect(save.requests[0]!.body).toEqual({
    ...rest,
    name: "renamed-agent",
    expectedRevision: undefined,
  });
});

it("declares an expense result and review file and blocks save and test while they conflict", async () => {
  // Wide screens show the draft test beside the editor.
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: query.includes("min-width"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as MediaQueryList,
  );
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  renderEditor({ detail: detail(), onReload: vi.fn() });
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const fill = (element: HTMLElement, value: string) =>
    fireEvent.change(element, { target: { value } });
  const pickType = (position: number, option: string) => {
    fireEvent.click(
      screen.getAllByRole("combobox", { name: "Type" })[position]!,
    );
    fireEvent.click(
      screen.getAllByRole("option", { name: option, hidden: true })[position]!,
    );
  };

  fireEvent.click(screen.getByRole("button", { name: /^Inputs and outputs/ }));
  click("Add result field");
  fill(screen.getByRole("textbox", { name: "Field name" }), "amount");
  pickType(0, "Number");
  click("Add result field");
  fill(screen.getAllByRole("textbox", { name: "Field name" })[1]!, "decision");
  pickType(1, "Choice");
  click("Add expected file");
  fill(screen.getByRole("textbox", { name: "File name" }), "review.md");
  fireEvent.click(screen.getByRole("switch", { name: "Required file" }));

  fill(screen.getByRole("textbox", { name: "Task" }), "Review this expense");
  // Unsaved edits are never tested.
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
  click("Save draft");
  expect(save.requests).toHaveLength(0);
  const choices = screen.getByRole("textbox", { name: "Choices" });
  expect(choices).toHaveAccessibleDescription(/Add at least one option/);
  await waitFor(() => expect(choices).toHaveFocus());

  fill(choices, "approve, reject");
  click("Save draft");
  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]!.body.io).toEqual({
    output: {
      schema: {
        type: "object",
        properties: {
          amount: { type: "number" },
          decision: { type: "string", enum: ["approve", "reject"] },
        },
        additionalProperties: false,
      },
      files: [{ name: "review.md", required: true }],
    },
  });
});

it("refuses to test a draft whose stored result schema cannot compile", async () => {
  mocks.search = "tab=test";
  const stored = AgentSpec.Info.parse({
    ...spec(),
    io: { output: { schema: { type: "array" } } },
  });
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const draftRecord = AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 3,
    hash: "d".repeat(64),
    spec: stored,
    errors: [],
    labels: {},
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  renderEditor({ detail: detail({ spec: stored }), draftRecord });

  fireEvent.change(screen.getByRole("textbox", { name: "Task" }), {
    target: { value: "Go" },
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Test" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Test" }));

  expect(
    screen.getByText(/Fix this before testing.*must describe an object/),
  ).toBeInTheDocument();
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).includes("/runs")),
  ).toHaveLength(0);
});

it("keeps a result schema without an object root until the builder removes it", () => {
  const stored = AgentSpec.Info.parse({
    ...spec(),
    io: { output: { schema: { type: "array" } } },
  });
  renderEditor({ detail: detail({ spec: stored }) });

  fireEvent.click(screen.getByRole("button", { name: /^Inputs and outputs/ }));
  expect(
    screen.getByRole("button", { name: "Add result field" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Remove result schema" }));
  expect(
    screen.getByRole("button", { name: "Add result field" }),
  ).toBeEnabled();
});

it("sets completion rules and saves them to the draft", async () => {
  const save = stubSaveDraft((body) => draftFromBody(body, 2));
  renderEditor({ detail: detail(), onReload: vi.fn() });

  fireEvent.click(screen.getByRole("button", { name: /^Completion rules/ }));
  fireEvent.click(
    screen.getByRole("switch", { name: /Check answers against these rules/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Add evidence" }));
  fireEvent.click(screen.getByRole("combobox", { name: "Evidence 1" }));
  fireEvent.click(screen.getByText("A tool call succeeded"));
  fireEvent.change(screen.getByRole("textbox", { name: /Tool name 1/ }), {
    target: { value: "tickets_create" },
  });
  fireEvent.click(
    screen.getByRole("combobox", { name: "Corrections allowed" }),
  );
  fireEvent.click(screen.getByRole("option", { name: "3", hidden: true }));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  await waitFor(() => expect(save.requests).toHaveLength(1));
  expect(save.requests[0]!.body).toMatchObject({
    completion: {
      enabled: true,
      maxCorrections: 3,
      evidence: [{ type: "tool", tool: "tickets_create" }],
    },
  });
});
