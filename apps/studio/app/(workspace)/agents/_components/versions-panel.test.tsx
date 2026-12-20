import { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentEditor, type AgentDetail } from "./agent-editor";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-15T10:30:00.000Z";

const nav = vi.hoisted(() => ({ search: "tab=versions" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function detail(): AgentDetail {
  return {
    spec: AgentSpec.Info.parse({
      id: AGENT_ID,
      name: "orders-agent",
      description: "Orders helper",
      category: "common",
    }),
    errors: [],
    revision: 1,
  };
}

function draftRecord(
  overrides: Partial<AgentSpec.Draft> = {},
): AgentSpec.Draft {
  return AgentSpec.Draft.parse({
    agentID: AGENT_ID,
    revision: 3,
    hash: "b".repeat(64),
    spec: detail().spec,
    errors: [],
    labels: { latest: 2, production: 2 },
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  });
}

function renderEditor(draft?: AgentSpec.Draft) {
  return render(
    <AgentEditor
      detail={detail()}
      draftRecord={draft}
      items={[]}
      agents={[]}
      toolboxes={[]}
      providers={[]}
    />,
  );
}

beforeEach(() => {
  clearClientCache();
  nav.search = "tab=versions";
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("shows agent history with changelog and author and diffs any two versions side by side", async () => {
  const versions = [
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "First version",
      author: "alice",
      createdAt: STAMP,
    }),
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: null,
      author: "system",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/draft`)) {
      return json(draftRecord());
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions/1/diff/2`)) {
      return json({
        fields: [{ path: "prompt", before: "Old prompt", after: "New prompt" }],
        files: [],
      });
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions/2/diff/1`)) {
      return json({
        fields: [{ path: "prompt", before: "New prompt", after: "Old prompt" }],
        files: [],
      });
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions/2/diff/2`)) {
      return json({ fields: [], files: [] });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  renderEditor();

  const history = await screen.findByRole("table", {
    name: "Agent versions",
  });
  expect(within(history).getByText("v1")).toBeInTheDocument();
  expect(within(history).getByText("v2")).toBeInTheDocument();
  expect(within(history).getByText("First version")).toBeInTheDocument();
  expect(within(history).getByText("No changelog")).toBeInTheDocument();
  expect(within(history).getByText("alice")).toBeInTheDocument();
  expect(within(history).getByText("system")).toBeInTheDocument();

  const diffTable = await screen.findByRole("table", {
    name: "Version diff",
  });
  expect(within(diffTable).getByText("prompt")).toBeInTheDocument();
  expect(within(diffTable).getByText("Old prompt")).toBeInTheDocument();
  expect(within(diffTable).getByText("New prompt")).toBeInTheDocument();
  expect(
    within(diffTable).getByRole("columnheader", { name: "Version 1" }),
  ).toBeInTheDocument();
  expect(
    within(diffTable).getByRole("columnheader", { name: "Version 2" }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("From version"), {
    target: { value: "2" },
  });

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/agents/${AGENT_ID}/versions/2/diff/2`,
    ),
  );
  expect(
    await screen.findByText("No differences between the selected versions."),
  ).toBeInTheDocument();
});

it("publishes the saved draft with its changelog and expected revision", async () => {
  const versions = [
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "First",
      author: "alice",
      createdAt: STAMP,
    }),
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Second",
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`) && !init?.method) {
        return json(versions);
      }
      if (
        url.endsWith(`/api/agents/${AGENT_ID}/versions`) &&
        init?.method === "POST"
      ) {
        return json(
          AgentSpec.Version.parse({
            agentID: AGENT_ID,
            version: 3,
            hash: "c".repeat(64),
            changelog: "Third",
            author: "admin",
            createdAt: STAMP,
            spec: detail().spec,
          }),
        );
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/draft`)) {
        return json(
          draftRecord({
            revision: 8,
            hash: "c".repeat(64),
            labels: { latest: 3, production: 3 },
          }),
        );
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions/2/diff/2`)) {
        return json({ fields: [], files: [] });
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  renderEditor(draftRecord({ revision: 7, hash: "c".repeat(64) }));

  fireEvent.change(screen.getByLabelText("Changelog (optional)"), {
    target: { value: "  Third  " },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Publish" }));

  await waitFor(() => {
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "POST",
    );
    expect(post).toBeDefined();
    expect(JSON.parse(String((post![1] as RequestInit).body))).toEqual({
      changelog: "Third",
      expectedDraftRevision: 7,
    });
  });
  expect(await screen.findByText("Published v3.")).toBeInTheDocument();
});

it("promotes a label and rolls a label back to its previous version", async () => {
  const versions = [
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "First",
      author: "alice",
      createdAt: STAMP,
    }),
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Second",
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const puts: {
    url: string;
    body: Record<string, unknown>;
  }[] = [];
  let labels: Record<string, number> = {
    latest: 2,
    production: 2,
    staging: 1,
  };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions`) && !init?.method) {
        return json(versions);
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/draft`)) {
        return json(draftRecord({ labels }));
      }
      if (
        url.includes(`/api/agents/${AGENT_ID}/labels/`) &&
        init?.method === "PUT"
      ) {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        puts.push({ url, body });
        const label = decodeURIComponent(url.split("/labels/")[1]!);
        labels = { ...labels, [label]: Number(body.version) };
        return json({ label, version: body.version });
      }
      if (url.endsWith(`/api/agents/${AGENT_ID}/versions/2/diff/2`)) {
        return json({ fields: [], files: [] });
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  renderEditor(
    draftRecord({ labels: { latest: 2, production: 2, staging: 1 } }),
  );

  await screen.findByRole("table", { name: "Agent versions" });
  fireEvent.change(screen.getByLabelText("Label"), {
    target: { value: "staging" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Promote" }));
  await waitFor(() => expect(puts).toHaveLength(1));
  expect(puts[0]).toEqual({
    url: `/api/agents/${AGENT_ID}/labels/staging`,
    body: { version: 2, expectedVersion: 1 },
  });

  fireEvent.click(
    screen.getByRole("button", { name: "Roll back production to v1" }),
  );
  await waitFor(() => expect(puts).toHaveLength(2));
  expect(puts[1]).toEqual({
    url: `/api/agents/${AGENT_ID}/labels/production`,
    body: {
      version: 1,
      expectedVersion: 2,
      reason: "Roll back to v1",
    },
  });
});

function stubDownload() {
  const blobs: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob);
    return "blob:manifest";
  });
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
  return {
    blobs,
    revokeObjectURL,
    clicked: () => clicked,
    restore: () => click.mockRestore(),
  };
}

it("exports a published agent version and downloads the attachment", async () => {
  const versions = [
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "First",
      author: "alice",
      createdAt: STAMP,
    }),
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Second",
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
      return json(versions);
    }
    if (
      url.includes(`/api/agents/${AGENT_ID}/versions/`) &&
      url.includes("/diff/")
    ) {
      return json({ fields: [], files: [] });
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/export?version=2`)) {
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
  const download = stubDownload();

  renderEditor(draftRecord());
  await screen.findByRole("table", { name: "Agent versions" });
  fireEvent.click(screen.getByRole("button", { name: "Export version 2" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/agents/${AGENT_ID}/export?version=2`,
      { method: "GET", headers: { Accept: "*/*" } },
    ),
  );
  expect(download.clicked()).toEqual({
    href: "blob:manifest",
    download: "orders-agent.yaml",
  });
  expect(download.blobs[0]).toBeInstanceOf(Blob);
  expect(download.revokeObjectURL).toHaveBeenCalledWith("blob:manifest");
  download.restore();
});

it("shows an agent export failure in the versions panel", async () => {
  const versions = [
    AgentSpec.VersionSummary.parse({
      agentID: AGENT_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: null,
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith(`/api/agents/${AGENT_ID}/versions`)) {
      return json(versions);
    }
    if (url.includes("/diff/")) {
      return json({ fields: [], files: [] });
    }
    if (url.endsWith(`/api/agents/${AGENT_ID}/export?version=1`)) {
      return json(
        {
          error: {
            code: "not_found",
            message: "No exported version with that number",
          },
        },
        404,
      );
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  renderEditor(draftRecord());
  await screen.findByRole("table", { name: "Agent versions" });
  fireEvent.click(screen.getByRole("button", { name: "Export version 1" }));
  expect(
    await screen.findByText("No exported version with that number"),
  ).toBeInTheDocument();
});
