import { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { RegistryEditor } from "./registry-editor";

const POLICY_ID = "pol_01900000-0000-7000-8000-000000000010";
const SKILL_ID = "skl_01900000-0000-7000-8000-000000000011";
const STAMP = "2026-01-15T10:30:00.000Z";

const nav = vi.hoisted(() => ({ search: "tab=versions" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/registry",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function policy(overrides: Record<string, unknown> = {}): Registry.Item {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    description: "Safety rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { rules: { write_file: "deny" }, noRemember: [] },
    ...overrides,
  });
}

function skill(): Registry.Item {
  return Registry.Item.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "travel-policy",
    description: "Board policy",
    category: "travel",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { body: "Read this.", files: [] },
  });
}

const unused = { agents: [], ceiling: false };

async function choose(version: string, action: string) {
  fireEvent.click(
    screen.getByRole("button", { name: `Actions for ${version}` }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

beforeEach(() => {
  clearClientCache();
  nav.search = "tab=versions";
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("shows history with changelog and author and diffs any two versions side by side", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial release",
      author: "alice",
      createdAt: STAMP,
    }),
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: null,
      author: "system",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
      return json([]);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions/1/diff/2`)) {
      return json({
        fields: [
          { path: "spec.rules.write_file", before: "ask", after: "deny" },
        ],
        files: [],
      });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions/2/diff/1`)) {
      return json({
        fields: [
          { path: "spec.rules.write_file", before: "deny", after: "ask" },
        ],
        files: [],
      });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions/1/diff/1`)) {
      return json({ fields: [], files: [] });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<RegistryEditor detail={policy()} usage={unused} />);

  const history = await screen.findByRole("list", { name: "Versions" });
  await within(history).findByText("v2");
  expect(within(history).getByText("v1")).toBeInTheDocument();
  expect(within(history).getByText("v2")).toBeInTheDocument();
  expect(within(history).getByText("Initial release")).toBeInTheDocument();
  expect(within(history).getByText(/alice/)).toBeInTheDocument();
  expect(within(history).getByText(/system/)).toBeInTheDocument();
  // Hashes wait behind the version's details.
  expect(screen.queryByText(/a{64}/)).toBeNull();

  const diffTable = await screen.findByRole("table", {
    name: "Version diff",
  });
  expect(
    within(diffTable).getByText("spec.rules.write_file"),
  ).toBeInTheDocument();
  expect(within(diffTable).getByText("ask")).toBeInTheDocument();
  expect(within(diffTable).getByText("deny")).toBeInTheDocument();
  expect(
    within(diffTable).getByRole("columnheader", { name: "Version 1" }),
  ).toBeInTheDocument();
  expect(
    within(diffTable).getByRole("columnheader", { name: "Version 2" }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("To version"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("From version"), {
    target: { value: "2" },
  });

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${POLICY_ID}/versions/2/diff/1`,
    ),
  );
  const reversed = await screen.findByRole("table", {
    name: "Version diff",
  });
  expect(
    await within(reversed).findByRole("columnheader", { name: "Version 2" }),
  ).toBeInTheDocument();
  expect(
    within(reversed).getByRole("columnheader", { name: "Version 1" }),
  ).toBeInTheDocument();
});

it("shows skill file changes between versions", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: SKILL_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial",
      author: "system",
      createdAt: STAMP,
    }),
    Registry.VersionSummary.parse({
      itemID: SKILL_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Add file",
      author: "system",
      createdAt: STAMP,
    }),
  ];
  const fileHash = "c".repeat(64);
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${SKILL_ID}/releases`)) {
      return json([]);
    }
    if (url.endsWith(`/api/registry/${SKILL_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/registry/${SKILL_ID}/versions/1/diff/2`)) {
      return json({
        fields: [],
        files: [{ name: "policy.pdf", before: null, after: fileHash }],
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<RegistryEditor detail={skill()} usage={unused} />);

  expect(await screen.findByText("File changes")).toBeInTheDocument();
  const files = await screen.findByRole("table", {
    name: "File changes between versions",
  });
  expect(within(files).getByText("policy.pdf")).toBeInTheDocument();
  expect(within(files).getByText(fileHash)).toBeInTheDocument();
  expect(within(files).getByText("Not set")).toBeInTheDocument();
});

it("shows no differences for the only version", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: null,
      author: "system",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
      return json([]);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions/1/diff/1`)) {
      return json({ fields: [], files: [] });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<RegistryEditor detail={policy()} usage={unused} />);

  expect(
    await screen.findByText("No differences between the selected versions."),
  ).toBeInTheDocument();
});

it("shows release history for publishes, label moves and deprecations", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial",
      author: "system",
      createdAt: STAMP,
    }),
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Rewrite",
      author: "admin",
      createdAt: STAMP,
    }),
  ];
  const releases = [
    {
      time: STAMP,
      actor: "system",
      itemID: POLICY_ID,
      action: "published",
      to: 1,
    },
    {
      time: STAMP,
      actor: "usr_admin",
      itemID: POLICY_ID,
      action: "promoted",
      label: "production",
      from: 1,
      to: 2,
      reason: "Ship it",
    },
    {
      time: STAMP,
      actor: "usr_admin",
      itemID: POLICY_ID,
      action: "rolled_back",
      label: "production",
      from: 2,
      to: 1,
      reason: "Bad rollout",
    },
    {
      time: STAMP,
      actor: "usr_admin",
      itemID: POLICY_ID,
      action: "deprecated",
      to: 2,
      reason: "Old version",
    },
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
      return json(versions);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
      return json(releases);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions/1/diff/2`)) {
      return json({ fields: [], files: [] });
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);

  render(<RegistryEditor detail={policy()} usage={unused} />);

  const table = await screen.findByRole("table", {
    name: "Registry item release history",
  });
  expect(within(table).getByText("Published")).toBeInTheDocument();
  expect(within(table).getByText("Promoted")).toBeInTheDocument();
  expect(within(table).getByText("Rolled back")).toBeInTheDocument();
  expect(within(table).getByText("Deprecated")).toBeInTheDocument();
  expect(within(table).getByText("v1 → v2")).toBeInTheDocument();
  expect(within(table).getByText("v2 → v1")).toBeInTheDocument();
  expect(within(table).getByText("Ship it")).toBeInTheDocument();
  expect(within(table).getByText("Bad rollout")).toBeInTheDocument();
  expect(within(table).getByText("Old version")).toBeInTheDocument();
  expect(screen.queryByText("Unpublished changes")).toBeNull();
});

it("deprecates a version with an optional reason", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "Initial",
      author: "system",
      createdAt: STAMP,
    }),
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Rewrite",
      author: "admin",
      createdAt: STAMP,
    }),
  ];
  const deprecated = Registry.Version.parse({
    itemID: POLICY_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: "Rewrite",
    author: "admin",
    createdAt: STAMP,
    deprecated: true,
    spec: { rules: {}, noRemember: [] },
  });
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.endsWith("/deprecate")) {
        return json(deprecated);
      }
      if (url.endsWith("/api/settings")) {
        return json({ registry: { allowEnv: [] }, revision: 0 });
      }
      if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
        return json(versions);
      }
      if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
        return json([]);
      }
      if (url.endsWith(`/api/registry/${POLICY_ID}/versions/1/diff/2`)) {
        return json({ fields: [], files: [] });
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);

  render(<RegistryEditor detail={policy()} usage={unused} />);

  await screen.findByRole("button", { name: "Details of v2" });
  await choose("v2", "Deprecate version 2");
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Reason (optional)"), {
    target: { value: "Replaced" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Deprecate" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${POLICY_ID}/versions/2/deprecate`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ reason: "Replaced" }),
      }),
    ),
  );
});

it("says what is not live, publishes the saved item and makes the latest version live", async () => {
  nav.search = "tab=versions";
  const detail = policy({ labels: { latest: 2, production: 1 } });
  const version = Registry.Version.parse({
    itemID: POLICY_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: null,
    author: "usr_admin",
    createdAt: STAMP,
    spec: { rules: { write_file: "deny" }, noRemember: [] },
  });
  const promoted = policy({ labels: { latest: 2, production: 2 } });
  const writes: Array<{ url: string; method?: string; body?: string }> = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/settings")) {
        return json({
          registry: { allowEnv: [], autoPromote: false },
          revision: 0,
        });
      }
      if (
        url.endsWith(`/api/registry/${POLICY_ID}/versions`) &&
        init?.method === "POST"
      ) {
        writes.push({
          url,
          method: init.method,
          body: typeof init.body === "string" ? init.body : undefined,
        });
        return json(version);
      }
      if (
        url.endsWith(`/api/registry/${POLICY_ID}/labels/production`) &&
        init?.method === "PUT"
      ) {
        writes.push({
          url,
          method: init.method,
          body: typeof init.body === "string" ? init.body : undefined,
        });
        return json(promoted);
      }
      if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
        return json([version]);
      }
      if (url.endsWith(`/labels/production/gate`)) {
        return json({ requireTests: false });
      }
      if (url.endsWith(`/api/registry/${POLICY_ID}/checks`)) return json([]);
      return json([]);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const onReload = vi.fn();

  render(<RegistryEditor detail={detail} usage={unused} onReload={onReload} />);

  expect(
    await screen.findByText("v1 is live · v2 is not live yet"),
  ).toBeInTheDocument();
  // Publishing again is the draft's own action; the Release tab has no button for it.
  expect(
    screen.queryByRole("button", { name: "Publish saved item" }),
  ).toBeNull();
  await choose("Draft", "Publish saved item");
  await waitFor(() =>
    expect(writes).toEqual([
      {
        url: `/api/registry/${POLICY_ID}/versions`,
        method: "POST",
        body: "{}",
      },
    ]),
  );

  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Make v2 live" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Make v2 live" }));
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Promote" });
  await waitFor(() => expect(confirm).toBeEnabled());
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(writes).toEqual([
      {
        url: `/api/registry/${POLICY_ID}/versions`,
        method: "POST",
        body: "{}",
      },
      {
        url: `/api/registry/${POLICY_ID}/labels/production`,
        method: "PUT",
        body: JSON.stringify({ version: 2, expectedVersion: 1 }),
      },
    ]),
  );
  expect(onReload).toHaveBeenCalledTimes(2);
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

it("exports a published version from its row menu and downloads the attachment", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: "First",
      author: "alice",
      createdAt: STAMP,
    }),
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 2,
      hash: "b".repeat(64),
      changelog: "Second",
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
      return json([]);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
      return json(versions);
    }
    if (
      url.includes(`/api/registry/${POLICY_ID}/versions/`) &&
      url.includes("/diff/")
    ) {
      return json({ fields: [], files: [] });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/export?version=2`)) {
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
  const download = stubDownload();

  render(<RegistryEditor detail={policy()} usage={unused} />);
  await screen.findByRole("button", { name: "Details of v2" });
  await choose("v2", "Export version 2");

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${POLICY_ID}/export?version=2`,
      { method: "GET", headers: { Accept: "*/*" } },
    ),
  );
  expect(download.clicked()).toEqual({
    href: "blob:manifest",
    download: "safety.yaml",
  });
  expect(download.blobs[0]).toBeInstanceOf(Blob);
  expect(download.revokeObjectURL).toHaveBeenCalledWith("blob:manifest");
  download.restore();
});

it("shows an export failure above the versions", async () => {
  const versions = [
    Registry.VersionSummary.parse({
      itemID: POLICY_ID,
      version: 1,
      hash: "a".repeat(64),
      changelog: null,
      author: "alice",
      createdAt: STAMP,
    }),
  ];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/settings")) {
      return json({ registry: { allowEnv: [] }, revision: 0 });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/releases`)) {
      return json([]);
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/versions`)) {
      return json(versions);
    }
    if (url.includes("/diff/")) {
      return json({ fields: [], files: [] });
    }
    if (url.endsWith(`/api/registry/${POLICY_ID}/export?version=1`)) {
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

  render(<RegistryEditor detail={policy()} usage={unused} />);
  await screen.findByRole("button", { name: "Details of v1" });
  await choose("v1", "Export version 1");
  expect(
    await screen.findByText("No exported version with that number"),
  ).toBeInTheDocument();
});
