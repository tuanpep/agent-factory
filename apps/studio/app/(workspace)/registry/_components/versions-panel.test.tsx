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

function policy(): Registry.Item {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    description: "Safety rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { rules: { write_file: "deny" }, noRemember: [] },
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

  const history = await screen.findByRole("table", {
    name: "Registry item versions",
  });
  expect(within(history).getByText("v1")).toBeInTheDocument();
  expect(within(history).getByText("v2")).toBeInTheDocument();
  expect(within(history).getByText("Initial release")).toBeInTheDocument();
  expect(within(history).getByText("No changelog")).toBeInTheDocument();
  expect(within(history).getByText("alice")).toBeInTheDocument();
  expect(within(history).getByText("system")).toBeInTheDocument();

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

  expect(await screen.findByText("Skill file changes")).toBeInTheDocument();
  const files = await screen.findByRole("table", {
    name: "Skill file changes between versions",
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

it("exports a published version from the version table and downloads the attachment", async () => {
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
  await screen.findByRole("table", { name: "Registry item versions" });
  fireEvent.click(screen.getByRole("button", { name: "Export version 2" }));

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

it("shows an export failure in the versions panel", async () => {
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
  await screen.findByRole("table", { name: "Registry item versions" });
  fireEvent.click(screen.getByRole("button", { name: "Export version 1" }));
  expect(
    await screen.findByText("No exported version with that number"),
  ).toBeInTheDocument();
});
