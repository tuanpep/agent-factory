import { Client } from "@xone/contracts/client";
import type { McpReview } from "@xone/contracts/mcp-review";
import { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { RegistryEditor } from "./registry-editor";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  get: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
  fileText: vi.fn(),
  removeFile: vi.fn(),
  test: vi.fn(),
  reviews: vi.fn(),
  acceptReview: vi.fn(),
  settingsGet: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  usePathname: () => "/registry",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    registry: {
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      get: (...args: unknown[]) => mocks.get(...args),
      upload: (...args: unknown[]) => mocks.upload(...args),
      download: (...args: unknown[]) => mocks.download(...args),
      fileText: (...args: unknown[]) => mocks.fileText(...args),
      removeFile: (...args: unknown[]) => mocks.removeFile(...args),
      test: (...args: unknown[]) => mocks.test(...args),
      reviews: (...args: unknown[]) => mocks.reviews(...args),
      acceptReview: (...args: unknown[]) => mocks.acceptReview(...args),
    },
    settings: {
      get: (...args: unknown[]) => mocks.settingsGet(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const POLICY_ID = "pol_01900000-0000-7000-8000-000000000010";
const NEW_ID = "pol_01900000-0000-7000-8000-000000000099";
const NEW_PROMPT_ID = "prm_01900000-0000-7000-8000-000000000098";
const SKILL_ID = "skl_01900000-0000-7000-8000-000000000011";
const FILE_ID = "fil_01900000-0000-7000-8000-000000000021";
const PROMPT_ID = "prm_01900000-0000-7000-8000-000000000013";
const MCP_ID = "mcp_01900000-0000-7000-8000-000000000012";
const AGENT_ID = "agt_01900000-0000-7000-8000-000000000020";

function policy(overrides: Record<string, unknown> = {}): Registry.Item {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    description: "Safety rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: {
      rules: { write_file: { "*.md": "allow" } },
      noRemember: ["spend_money"],
    },
    ...overrides,
  });
}

function prompt(overrides: Record<string, unknown> = {}): Registry.Item {
  return Registry.Item.parse({
    id: PROMPT_ID,
    kind: "prompt",
    name: "voice",
    description: "Voice rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { body: "Be brief." },
    ...overrides,
  });
}

function skillFile(
  overrides: Partial<Registry.SkillFile> = {},
): Registry.SkillFile {
  return Registry.SkillFile.parse({
    id: FILE_ID,
    name: "policy.pdf",
    contentType: "application/pdf",
    size: 5,
    chars: 19,
    uploadedAt: STAMP,
    ...overrides,
  });
}

function skill(files: Registry.SkillFile[] = []): Registry.Item {
  return Registry.Item.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "travel-policy",
    description: "When to check fares",
    category: "travel",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { body: "Check the policy.", files },
  });
}

function mcp(transport?: Record<string, unknown>): Registry.Item {
  return Registry.Item.parse({
    id: MCP_ID,
    kind: "mcp",
    name: "GitHub",
    description: "GitHub tools",
    category: "dev",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: {
      prefix: "gh",
      transport: transport ?? {
        type: "http",
        url: "https://mcp.example.test/rpc",
        headers: { authorization: "Bearer ${env:GITHUB_TOKEN}" },
      },
    },
  });
}

function definition(description: string): Toolbox.Definition {
  return {
    name: "gh_search",
    description,
    parameters: { type: "object", properties: {} },
    strict: false,
  };
}

function review(
  state: McpReview.State,
  overrides: Partial<McpReview.Record> = {},
): McpReview.Record {
  return {
    serverID: MCP_ID,
    serverName: "GitHub",
    toolName: "gh_search",
    remoteName: "search",
    state,
    baseline: definition("Baseline tool description"),
    current: definition("Changed tool description"),
    baselineHash: "a".repeat(64),
    currentHash: "b".repeat(64),
    changedAt: null,
    reviewedAt: null,
    note: null,
    ...overrides,
  };
}

const unused = { agents: [], ceiling: false };

beforeEach(() => {
  mocks.search = "";
  clearClientCache();
  mocks.push.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.remove.mockReset();
  mocks.get.mockReset();
  mocks.upload.mockReset();
  mocks.download.mockReset();
  mocks.fileText.mockReset();
  mocks.removeFile.mockReset();
  mocks.test.mockReset();
  mocks.reviews.mockReset().mockResolvedValue([]);
  mocks.acceptReview.mockReset();
  mocks.settingsGet.mockReset().mockResolvedValue({
    registry: { allowEnv: ["GITHUB_TOKEN"] },
  });
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("edits and saves a policy with ordered rules, noRemember tags and the last-match hint", async () => {
  const detail = policy();
  mocks.update.mockResolvedValue(policy({ name: "safety2" }));
  render(<RegistryEditor detail={detail} usage={unused} />);

  expect(
    await screen.findByRole("heading", { name: "safety" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Policy")).toBeInTheDocument();
  expect(screen.getByText(/Last matching pattern wins/)).toBeInTheDocument();
  expect(screen.getByText("spend_money")).toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: /^Never remembered tools/ }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "safety2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  expect(mocks.update).toHaveBeenCalledWith(POLICY_ID, {
    kind: "policy",
    name: "safety2",
    description: "Safety rules",
    category: "common",
    spec: {
      rules: { write_file: { "*.md": "allow" } },
      noRemember: ["spend_money"],
    },
    revision: 1,
  });
  expect(await screen.findByText("Saved")).toBeInTheDocument();
});

it("shows version tabs for versioned items and sends a trimmed changelog on save", async () => {
  mocks.update.mockResolvedValue(policy({ name: "safety2" }));
  render(<RegistryEditor detail={policy()} usage={unused} />);

  expect(screen.getByRole("tab", { name: "Editor" })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Versions" })).toBeInTheDocument();
  const changelog = screen.getByLabelText("Changelog (optional)");
  fireEvent.change(changelog, { target: { value: "  Tighter rules  " } });
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "safety2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(
      POLICY_ID,
      expect.objectContaining({ changelog: "Tighter rules" }),
    ),
  );
  await waitFor(() => expect(changelog).toHaveValue(""));
});

it("keeps MCP items unversioned without version tabs or a changelog field", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<RegistryEditor detail={mcp()} usage={unused} />);

  expect(screen.queryByRole("tab", { name: "Versions" })).toBeNull();
  expect(screen.queryByLabelText("Changelog (optional)")).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("shows a saved-after hint for a new item instead of checking usage", () => {
  render(<RegistryEditor kind="policy" />);

  expect(
    screen.getByRole("heading", { name: "New registry item" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Usage is checked after the item is saved."),
  ).toBeInTheDocument();
  expect(screen.queryByText("Checking usage...")).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
});

it("validates a new policy and creates it with defaults", async () => {
  const created = policy({
    id: NEW_ID,
    name: "new-policy",
    category: "travel",
  });
  mocks.create.mockResolvedValue(created);
  render(<RegistryEditor kind="policy" />);

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
  expect(mocks.create).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "new-policy" },
  });
  fireEvent.change(screen.getByLabelText(/^Category/), {
    target: { value: "travel" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  expect(mocks.create).toHaveBeenCalledWith({
    kind: "policy",
    name: "new-policy",
    description: "",
    category: "travel",
    spec: { rules: {}, noRemember: [] },
  });
  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith(`/registry/${NEW_ID}`),
  );
});

it("maps server field errors onto the form", async () => {
  mocks.update.mockRejectedValueOnce(
    new Client.Error(400, "Invalid input", [
      { path: ["name"], message: "A policy named 'safety' already exists" },
    ]),
  );
  render(<RegistryEditor detail={policy()} usage={unused} />);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const matches = await screen.findAllByText(
    /A policy named 'safety' already exists/,
  );
  expect(matches.length).toBeGreaterThan(0);
  expect(screen.getAllByText("Name").length).toBeGreaterThan(0);
});

it("creates a prompt block and requires its body", async () => {
  mocks.create.mockResolvedValue(
    prompt({
      id: NEW_PROMPT_ID,
      name: "greeting",
      spec: { body: "Say hello." },
    }),
  );
  render(<RegistryEditor kind="prompt" />);

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "greeting" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Prompt text" }), {
    target: { value: "Say hello." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  expect(mocks.create).toHaveBeenCalledWith({
    kind: "prompt",
    name: "greeting",
    description: "",
    category: "common",
    spec: { body: "Say hello." },
  });
});

it("disables delete while agents use the item or it is the ceiling", async () => {
  mocks.search = "tab=usage";
  const used = render(
    <RegistryEditor
      detail={policy()}
      usage={{
        agents: [
          {
            id: AGENT_ID,
            name: "Booker",
            ref: { label: "production" },
            resolvedVersion: 1,
            versionsBehind: 0,
          },
        ],
        ceiling: false,
      }}
    />,
  );
  const deleteButton = screen.getByRole("button", { name: "Delete" });
  expect(deleteButton).toBeDisabled();
  expect(screen.getByText(/1 agent uses this item/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Booker" })).toHaveAttribute(
    "href",
    `/agents/${AGENT_ID}`,
  );
  used.unmount();

  render(
    <RegistryEditor detail={policy()} usage={{ agents: [], ceiling: true }} />,
  );
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  expect(
    screen.getByText(/This policy is the permission ceiling/),
  ).toBeInTheDocument();
});

it("shows each using agent's ref form and lag behind production", () => {
  mocks.search = "tab=usage";
  render(
    <RegistryEditor
      detail={policy()}
      usage={{
        agents: [
          {
            id: AGENT_ID,
            name: "Booker",
            ref: { label: "production" },
            resolvedVersion: 3,
            versionsBehind: 0,
          },
          {
            id: "agt_01900000-0000-7000-8000-000000000021",
            name: "Legacy agent",
            ref: { version: 1 },
            resolvedVersion: 1,
            versionsBehind: 2,
          },
          {
            id: "agt_01900000-0000-7000-8000-000000000022",
            name: "Staging agent",
            ref: { label: "staging" },
            resolvedVersion: 1,
            versionsBehind: 1,
          },
        ],
        ceiling: false,
      }}
    />,
  );

  expect(
    screen.getByText("follows production → v3 · up to date with production"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("pinned v1 · 2 versions behind production"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("follows staging → v1 · 1 version behind production"),
  ).toBeInTheDocument();
});

it("deletes an unused item after confirmation and keeps the modal open on refusal", async () => {
  mocks.remove
    .mockRejectedValueOnce(new Client.Error(400, "Used by: agent-one"))
    .mockResolvedValueOnce(undefined);
  render(<RegistryEditor detail={policy()} usage={unused} />);

  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(
    await within(dialog).findByText("Used by: agent-one"),
  ).toBeInTheDocument();
  expect(mocks.push).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/registry"));
  expect(mocks.remove).toHaveBeenCalledWith(POLICY_ID);
});

it("shows a 409 conflict and reloads only after confirmation", async () => {
  const current = policy({ name: "server-name", description: "Server rules" });
  mocks.update.mockRejectedValueOnce(
    new Client.Error(
      409,
      "Conflict on save",
      [{ path: ["id"], message: "The registry item changed in storage" }],
      current,
    ),
  );
  render(<RegistryEditor detail={policy()} usage={unused} />);

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findAllByText("Conflict")).length).toBeGreaterThan(0);
  expect(screen.getByLabelText(/^Name/)).toHaveValue("renamed");

  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByText("Reload the latest saved item?"),
  ).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Reload" }));

  await waitFor(() =>
    expect(screen.getByLabelText(/^Name/)).toHaveValue("server-name"),
  );
  expect(screen.queryAllByText("Conflict")).toHaveLength(0);
});

it("handles skill file upload, extracted text, download and labelled remove", async () => {
  const file = skillFile();
  mocks.upload.mockResolvedValueOnce(file);
  mocks.fileText.mockResolvedValueOnce({ text: "Extracted policy text" });
  mocks.download.mockResolvedValueOnce(new Blob(["original"]));
  mocks.removeFile.mockResolvedValueOnce(undefined);
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const createURL = vi.fn(() => "blob:test");
  const revokeURL = vi.fn();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: createURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: revokeURL,
  });

  render(<RegistryEditor detail={skill()} usage={unused} />);
  const picker = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  expect(picker).toBeTruthy();
  expect(picker.accept).toContain(".pdf");
  expect(screen.getByText(/Maximum file size: 25 MB/)).toBeInTheDocument();

  const upload = new File(["hello"], "policy.pdf", {
    type: "application/pdf",
  });
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [upload],
  });
  fireEvent.change(picker);

  await waitFor(() =>
    expect(mocks.upload).toHaveBeenCalledWith(SKILL_ID, upload, "policy.pdf"),
  );
  expect(await screen.findByText("policy.pdf")).toBeInTheDocument();
  expect(screen.getByText("5 B · 19 characters extracted")).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", {
      name: "View extracted text from policy.pdf",
    }),
  );
  expect(await screen.findByText("Extracted policy text")).toBeInTheDocument();
  expect(mocks.fileText).toHaveBeenCalledWith(SKILL_ID, FILE_ID);

  fireEvent.click(
    screen.getByRole("button", { name: "Download original file policy.pdf" }),
  );
  await waitFor(() =>
    expect(mocks.download).toHaveBeenCalledWith(SKILL_ID, FILE_ID),
  );
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(createURL).toHaveBeenCalled();
  expect(revokeURL).toHaveBeenCalledWith("blob:test");

  fireEvent.click(
    screen.getByRole("button", { name: "Remove file policy.pdf" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() =>
    expect(mocks.removeFile).toHaveBeenCalledWith(SKILL_ID, FILE_ID),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Remove file policy.pdf" }),
    ).toBeNull(),
  );
  click.mockRestore();
});

it("validates file type/size locally and reports upload failures", async () => {
  render(<RegistryEditor detail={skill()} usage={unused} />);
  const picker = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;

  const bad = new File(["x"], "payload.exe");
  Object.defineProperty(picker, "files", { configurable: true, value: [bad] });
  fireEvent.change(picker);
  expect(
    await screen.findByText(
      "This file type is not supported for text extraction.",
    ),
  ).toBeInTheDocument();
  expect(mocks.upload).not.toHaveBeenCalled();

  const tooBig = new File(["x"], "big.pdf");
  Object.defineProperty(tooBig, "size", { value: Registry.MAX_FILE_BYTES + 1 });
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [tooBig],
  });
  fireEvent.change(picker);
  expect(
    await screen.findByText("The file is larger than 25 MB."),
  ).toBeInTheDocument();
  expect(mocks.upload).not.toHaveBeenCalled();

  mocks.upload.mockRejectedValueOnce(
    new Client.Error(400, "file: Cannot read text from 'broken.pdf'"),
  );
  const broken = new File(["x"], "broken.pdf");
  Object.defineProperty(picker, "files", {
    configurable: true,
    value: [broken],
  });
  fireEvent.change(picker);
  expect(
    await screen.findByText("file: Cannot read text from 'broken.pdf'"),
  ).toBeInTheDocument();
});

it("keeps skill files downloadable and viewable for read-only contributors without write controls", async () => {
  mocks.fileText.mockResolvedValueOnce({ text: "Policy text" });
  const detail = skill([skillFile()]);
  render(<RegistryEditor detail={detail} usage={unused} readOnly />);
  expect(
    await screen.findByText(
      "Only administrators can create, edit or delete registry items.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Upload file" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Remove file policy.pdf" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.getByLabelText(/^Name/)).toBeDisabled();

  const view = screen.getByRole("button", {
    name: "View extracted text from policy.pdf",
  });
  expect(view).not.toBeDisabled();
  fireEvent.click(view);
  expect(await screen.findByText("Policy text")).toBeInTheDocument();
});

it("shows an unsupported legacy stdio server without transport editing or save", async () => {
  render(
    <RegistryEditor
      detail={mcp({
        type: "stdio",
        command: "node",
        args: ["server.js"],
      })}
      usage={unused}
    />,
  );
  expect(
    await screen.findByText("Unsupported stdio server"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/This stored server uses the legacy stdio transport/),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/^URL/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(
    await screen.findByText(
      "No tool definitions have been discovered for this server yet.",
    ),
  ).toBeInTheDocument();
});

it("shows MCP fields and reviews read-only with a migration notice", async () => {
  mocks.reviews.mockResolvedValueOnce([review("changed")]);
  render(<RegistryEditor detail={mcp()} usage={unused} />);

  expect(
    await screen.findByRole("heading", { name: "GitHub" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByText("MCP servers moved to toolboxes"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Registry MCP servers are read-only/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Create an MCP source in a toolbox" }),
  ).toHaveAttribute("href", "/toolboxes/new");
  const prefix = screen.getByLabelText(/^Prefix/);
  expect(prefix).toHaveValue("gh");
  expect(prefix).toBeDisabled();
  expect(screen.getByLabelText(/^URL/)).toHaveValue(
    "https://mcp.example.test/rpc",
  );
  expect(screen.getByLabelText(/^URL/)).toBeDisabled();
  const headers = screen.getByRole("group", { name: "Headers" });
  expect(within(headers).getByLabelText("Value 1")).toHaveValue(
    "Bearer ${env:GITHUB_TOKEN}",
  );
  expect(within(headers).getByLabelText("Value 1")).toBeDisabled();

  expect(await screen.findByText("Changed")).toBeInTheDocument();
  expect(screen.getByText("a".repeat(64))).toBeInTheDocument();
  expect(screen.getByText("b".repeat(64))).toBeInTheDocument();
  expect(screen.getByText("Baseline definition")).toBeInTheDocument();
  expect(screen.getByText("Current definition")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Accept current definition" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  expect(screen.getByLabelText(/^Name/)).toBeDisabled();
  expect(mocks.test).not.toHaveBeenCalled();
});

it("does not allow creating a new registry MCP server", () => {
  render(<RegistryEditor kind="mcp" />);
  expect(
    screen.getByText("MCP servers moved to toolboxes"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.getByLabelText(/^URL/)).toBeDisabled();
});

it("shows MCP reviews read-only for contributors and warns on disallowed env refs", async () => {
  mocks.settingsGet.mockResolvedValueOnce({ registry: { allowEnv: [] } });
  mocks.reviews.mockResolvedValueOnce([review("changed")]);
  render(<RegistryEditor detail={mcp()} usage={unused} readOnly />);
  expect(await screen.findByText("Changed")).toBeInTheDocument();
  expect(
    await screen.findByText(/No environment names are allowed yet/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/These environment names are not allowed/),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Accept current definition" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.getByLabelText(/^Name/)).toBeDisabled();
});

it("exports the current draft manifest and hides export for MCP items", async () => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/registry/${POLICY_ID}/export`)) {
      return new Response("apiVersion: xone.dev/policy/v1\n", {
        status: 200,
        headers: {
          "Content-Type": "application/yaml",
          "Content-Disposition": 'attachment; filename="safety.yaml"',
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

  const view = render(<RegistryEditor detail={policy()} usage={unused} />);
  await screen.findByRole("heading", { name: "safety" });
  fireEvent.click(screen.getByRole("button", { name: "Export manifest" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${POLICY_ID}/export`,
      { method: "GET", headers: { Accept: "*/*" } },
    ),
  );
  expect(clicked).toEqual({
    href: "blob:manifest",
    download: "safety.yaml",
  });
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:manifest");
  click.mockRestore();
  view.unmount();

  render(<RegistryEditor detail={mcp()} usage={unused} />);
  expect(
    await screen.findByRole("heading", { name: "GitHub" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Export manifest" })).toBeNull();
});

it("shows a draft export failure alert", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "not_found",
              message: "No registry item with that ID",
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
    ),
  );
  render(<RegistryEditor detail={policy()} usage={unused} />);
  await screen.findByRole("heading", { name: "safety" });
  fireEvent.click(screen.getByRole("button", { name: "Export manifest" }));
  expect(
    await screen.findByText("Could not export the manifest"),
  ).toBeInTheDocument();
  expect(screen.getByText("No registry item with that ID")).toBeInTheDocument();
});
