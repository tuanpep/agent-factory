import { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { RegistryRelease } from "./registry-release";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/registry",
  useSearchParams: () => new URLSearchParams(),
}));

const ITEM_ID = "prm_01900000-0000-7000-8000-000000000010";
const STAMP = "2026-01-15T10:30:00.000Z";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function prompt(
  labels: Record<string, number> = {
    latest: 2,
    production: 2,
    staging: 1,
  },
): Registry.Item {
  return Registry.Item.parse({
    id: ITEM_ID,
    kind: "prompt",
    name: "voice",
    description: "Voice rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    labels,
    spec: { body: "Two." },
  });
}

const versions = [
  Registry.VersionSummary.parse({
    itemID: ITEM_ID,
    version: 1,
    hash: "a".repeat(64),
    changelog: "Initial",
    author: "system",
    createdAt: STAMP,
  }),
  Registry.VersionSummary.parse({
    itemID: ITEM_ID,
    version: 2,
    hash: "b".repeat(64),
    changelog: "Rewrite",
    author: "admin",
    createdAt: STAMP,
  }),
];

const usage: Registry.Usage = {
  agents: [
    {
      id: "agt_01900000-0000-7000-8000-000000000020",
      name: "Production Bot",
      ref: { label: "production" },
      resolvedVersion: 2,
      versionsBehind: 0,
    },
    {
      id: "agt_01900000-0000-7000-8000-000000000021",
      name: "Staging Bot",
      ref: { label: "staging" },
      resolvedVersion: 1,
      versionsBehind: 1,
    },
    {
      id: "agt_01900000-0000-7000-8000-000000000022",
      name: "Pinned Bot",
      ref: { version: 1 },
      resolvedVersion: 1,
      versionsBehind: 1,
    },
  ],
  ceiling: false,
};

function stubFetch(
  onWrite?: (url: string, init?: RequestInit) => Response | undefined,
) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method !== undefined && onWrite) {
        const response = onWrite(url, init);
        if (response) return response;
      }
      if (url.endsWith(`/api/registry/${ITEM_ID}/releases`)) return json([]);
      if (url.endsWith(`/api/registry/${ITEM_ID}/checks`)) return json([]);
      if (url.endsWith("/gate")) return json({ requireTests: false });
      if (url.endsWith(`/api/registry/${ITEM_ID}/versions`)) {
        return json(versions);
      }
      if (url.endsWith(`/api/registry/${ITEM_ID}/versions/1/diff/2`)) {
        return json({
          fields: [{ path: "body", before: "One.", after: "Two." }],
          files: [],
        });
      }
      if (url.endsWith(`/api/registry/${ITEM_ID}/versions/2/diff/1`)) {
        return json({
          fields: [{ path: "body", before: "Two.", after: "One." }],
          files: [],
        });
      }
      throw new Error(`Unexpected fetch ${url}`);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  clearClientCache();
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

async function choose(version: string, action: string) {
  await screen.findByRole("button", { name: `Details of ${version}` });
  fireEvent.click(
    screen.getByRole("button", { name: `Actions for ${version}` }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

it("shows each label on its version, marks what is live and never moves latest", async () => {
  stubFetch();
  render(<RegistryRelease summary="Saved" item={prompt()} usage={usage} />);

  const list = await screen.findByRole("list", { name: "Versions" });
  await within(list).findByText("v2");
  const [, newest, oldest] = within(list).getAllByRole("listitem");
  expect(within(newest!).getByText("production")).toBeInTheDocument();
  expect(within(newest!).getByText("latest")).toBeInTheDocument();
  expect(within(newest!).getByText("Live")).toBeInTheDocument();
  expect(within(oldest!).getByText("staging")).toBeInTheDocument();

  await choose("v1", "Roll back production to v1");
  await screen.findByRole("dialog");
  expect(screen.queryByRole("menuitem", { name: /latest/ })).toBeNull();
});

it("promotes a label with diff, impact list and reason", async () => {
  const onChanged = vi.fn();
  const updated = prompt({ latest: 2, production: 2, staging: 2 });
  const fetchMock = stubFetch((url, init) => {
    if (
      url.endsWith(`/api/registry/${ITEM_ID}/labels/staging`) &&
      init?.method === "PUT"
    ) {
      return json(updated);
    }
    return undefined;
  });
  render(
    <RegistryRelease
      summary="Saved"
      item={prompt()}
      usage={usage}
      onChanged={onChanged}
    />,
  );

  await choose("v2", "Promote staging to v2");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Current version: v1")).toBeInTheDocument();
  expect(
    await within(dialog).findByRole("table", { name: "Version diff" }),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("body")).toBeInTheDocument();
  expect(within(dialog).getByText("One.")).toBeInTheDocument();
  expect(within(dialog).getByText("Two.")).toBeInTheDocument();
  expect(
    within(dialog).getByText("Agents following staging"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("Staging Bot")).toBeInTheDocument();
  expect(
    within(dialog).getByText("Pinned versions (unaffected)"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("Pinned Bot")).toBeInTheDocument();
  expect(within(dialog).getAllByText("Unaffected").length).toBeGreaterThan(0);

  fireEvent.change(within(dialog).getByLabelText("Reason (optional)"), {
    target: { value: "  Ship it  " },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Promote" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${ITEM_ID}/labels/staging`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          version: 2,
          expectedVersion: 1,
          reason: "Ship it",
        }),
      }),
    ),
  );
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
});

it("rolls production back to an earlier version with reason and impact", async () => {
  const updated = prompt({ latest: 2, production: 1, staging: 1 });
  const fetchMock = stubFetch((url, init) => {
    if (
      url.endsWith(`/api/registry/${ITEM_ID}/labels/production`) &&
      init?.method === "PUT"
    ) {
      return json(updated);
    }
    return undefined;
  });
  render(<RegistryRelease summary="Saved" item={prompt()} usage={usage} />);

  await choose("v1", "Roll back production to v1");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Current version: v2")).toBeInTheDocument();
  expect(
    within(dialog).getByRole("combobox", { name: "Target version" }),
  ).toHaveValue("1");
  expect(
    await within(dialog).findByRole("table", { name: "Version diff" }),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByText("Agents following production"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("Production Bot")).toBeInTheDocument();
  expect(within(dialog).getByText("Pinned Bot")).toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText("Reason (optional)"), {
    target: { value: "Bad rollout" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${ITEM_ID}/labels/production`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          version: 1,
          expectedVersion: 2,
          reason: "Bad rollout",
        }),
      }),
    ),
  );
});

it("adds a new label after validating its name", async () => {
  const updated = prompt({ latest: 2, production: 2, staging: 1, canary: 2 });
  const fetchMock = stubFetch((url, init) => {
    if (
      url.endsWith(`/api/registry/${ITEM_ID}/labels/canary`) &&
      init?.method === "PUT"
    ) {
      return json(updated);
    }
    return undefined;
  });
  render(<RegistryRelease summary="Saved" item={prompt()} usage={usage} />);

  await choose("v2", "Add a label at v2");
  const dialog = await screen.findByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(/^Label name/), {
    target: { value: "latest" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add label" }));
  expect(
    await within(dialog).findByText("The latest label is reserved."),
  ).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalledWith(
    expect.stringContaining("/labels/latest"),
    expect.anything(),
  );

  fireEvent.change(within(dialog).getByLabelText(/^Label name/), {
    target: { value: "canary" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add label" }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/registry/${ITEM_ID}/labels/canary`,
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ version: 2 }),
      }),
    ),
  );
});

it("leaves only export to read-only viewers", async () => {
  stubFetch();
  render(
    <RegistryRelease summary="Saved" item={prompt()} usage={usage} readOnly />,
  );

  await screen.findByRole("button", { name: "Details of v1" });
  fireEvent.click(screen.getByRole("button", { name: "Actions for v1" }));
  const menu = await screen.findByRole("menu");
  expect(
    within(menu)
      .getAllByRole("menuitem", { hidden: true })
      .map((entry) => entry.textContent),
  ).toEqual(["Export version 1"]);
});
