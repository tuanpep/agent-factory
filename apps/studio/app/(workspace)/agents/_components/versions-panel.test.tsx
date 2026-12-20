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

function renderEditor() {
  return render(
    <AgentEditor
      detail={detail()}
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

  renderEditor();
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

  renderEditor();
  await screen.findByRole("table", { name: "Agent versions" });
  fireEvent.click(screen.getByRole("button", { name: "Export version 1" }));
  expect(
    await screen.findByText("No exported version with that number"),
  ).toBeInTheDocument();
});
