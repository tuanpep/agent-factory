import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { SourcesPanel } from "./sources-panel";
import { toDraft, type SourceDraft } from "../../_lib/toolbox-form";

vi.setConfig({ testTimeout: 20000 });

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const STAMP = "2026-01-01T00:00:00.000Z";

function openApiSpec(): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name: "catalog",
    description: "Catalog operations.",
    category: "items",
    prefix: "catalog",
    enabled: true,
    sources: [
      {
        type: "openapi",
        id: "catalog-openapi",
        name: "Catalog API",
        baseUrl: "https://catalog.example",
        allowHosts: ["catalog.example"],
        document: {
          fileID: "fil_01900000-0000-7000-8000-000000000010",
          hash: "a".repeat(64),
        },
        overlay: {
          overlay: "1.0.0",
          actions: [
            {
              target: "$.paths['/items'].get",
              update: { "x-xone-name": "browse_items" },
            },
          ],
        },
        operations: [
          {
            name: "browse_items",
            description: "List items.",
            method: "GET",
            path: "/items",
            risk: "read",
          },
        ],
      },
    ],
  });
}

function detail(spec = openApiSpec()): Toolbox.Detail {
  return {
    id: TOOLBOX_ID,
    spec,
    draftVersion: 3,
    draftHash: "a".repeat(64),
    publishedVersion: 2,
    publishedHash: "a".repeat(64),
    publishedAt: STAMP,
    lastTest: null,
    ownerID: null,
    ownerName: null,
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

function Harness({
  initial,
  onSources,
  onSynced,
  onConflict,
}: {
  initial: SourceDraft[];
  onSources?: (sources: SourceDraft[]) => void;
  onSynced?: (value: Toolbox.Detail) => void;
  onConflict?: (value: Toolbox.Conflict) => void;
}) {
  const [sources, setSources] = useState(initial);
  return (
    <SourcesPanel
      sources={sources}
      issues={{}}
      readOnly={false}
      secretNames={[]}
      toolboxID={TOOLBOX_ID}
      expectedDraftVersion={3}
      dirty={false}
      onSynced={onSynced ?? vi.fn()}
      onConflict={onConflict ?? vi.fn()}
      onChange={(next) => {
        setSources(next);
        onSources?.(next);
      }}
    />
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("renders an openapi source, edits its overlay curation and uploads a replacement document with a diff review", async () => {
  const onSources = vi.fn();
  const onSynced = vi.fn();
  const onConflict = vi.fn();
  const syncedDetail = detail();
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        detail: syncedDetail,
        diff: [
          {
            name: "browse_items",
            before: {
              name: "browse_items",
              description: "List items.",
              method: "GET",
              path: "/items",
              parameters: {},
              fixed: { query: {} },
              response: {},
              risk: "read",
            },
            after: {
              name: "browse_items",
              description: "Browse items.",
              method: "GET",
              path: "/items",
              parameters: {},
              fixed: { query: {} },
              response: {},
              risk: "read",
            },
          },
          {
            name: "get_item_history",
            before: null,
            after: {
              name: "get_item_history",
              description: "List history.",
              method: "GET",
              path: "/items/{id}/history",
              parameters: {},
              fixed: { query: {} },
              response: {},
              risk: "read",
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(
    <Harness
      initial={toDraft(openApiSpec()).sources}
      onSources={onSources}
      onSynced={onSynced}
      onConflict={onConflict}
    />,
  );

  expect(screen.getByText("OpenAPI")).toBeInTheDocument();
  expect(
    screen.getByText("fil_01900000-0000-7000-8000-000000000010"),
  ).toBeInTheDocument();
  expect(screen.getByText("browse_items")).toBeInTheDocument();

  const target = screen.getByLabelText("Target");
  expect(target).toHaveValue("$.paths['/items'].get");
  fireEvent.change(target, {
    target: { value: "$.paths['/items'].post" },
  });
  const sources = onSources.mock.calls.at(-1)?.[0] as SourceDraft[];
  const openapi = sources[0];
  if (!openapi || openapi.type !== "openapi")
    throw new Error("Expected openapi");
  expect(openapi.overlay.actions[0]?.target).toBe("$.paths['/items'].post");

  fireEvent.click(screen.getByRole("button", { name: "Add overlay action" }));
  const actions = (onSources.mock.calls.at(-1)?.[0] as SourceDraft[])[0];
  if (!actions || actions.type !== "openapi")
    throw new Error("Expected openapi");
  expect(actions.overlay.actions).toHaveLength(2);

  fireEvent.click(
    screen.getByRole("button", { name: "Upload / replace document" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Upload / replace OpenAPI document",
  });
  fireEvent.change(within(dialog).getByLabelText("OpenAPI JSON"), {
    target: {
      value: JSON.stringify({ openapi: "3.0.0", paths: {} }),
    },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sync document" }),
  );

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    `/api/toolboxes/${TOOLBOX_ID}/sources/catalog-openapi/sync`,
  );
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({
      document: { openapi: "3.0.0", paths: {} },
      expectedDraftVersion: 3,
    }),
  });
  expect(onSynced).toHaveBeenCalledWith(syncedDetail);
  expect(await within(dialog).findByText("Sync complete")).toBeInTheDocument();
  expect(within(dialog).getByText("Changed")).toBeInTheDocument();
  expect(within(dialog).getByText("Added")).toBeInTheDocument();
  expect(within(dialog).getByText(/Browse items/)).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", {
        name: "Upload / replace OpenAPI document",
      }),
    ).toBeNull(),
  );
});

it("shows upload and sync errors and maps conflicts", async () => {
  const onConflict = vi.fn();
  const current = detail();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "conflict",
            message: "Conflict",
            fields: [{ path: ["expectedDraftVersion"], message: "Stale" }],
            current,
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    ),
  );

  render(
    <Harness
      initial={toDraft(openApiSpec()).sources}
      onConflict={onConflict}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Upload / replace document" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Upload / replace OpenAPI document",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sync document" }),
  );
  expect(
    await within(dialog).findByText(
      "Choose a file or paste an OpenAPI JSON document first.",
    ),
  ).toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText("OpenAPI JSON"), {
    target: { value: "{bad" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sync document" }),
  );
  expect(
    await within(dialog).findByText("Enter a valid OpenAPI JSON document."),
  ).toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText("OpenAPI JSON"), {
    target: { value: JSON.stringify({ openapi: "3.0.0", paths: {} }) },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sync document" }),
  );
  await waitFor(() => expect(onConflict).toHaveBeenCalledTimes(1));
  expect(onConflict.mock.calls[0]?.[0]).toMatchObject({
    fields: [{ path: ["expectedDraftVersion"] }],
  });
  expect(
    await within(dialog).findByText(
      "The toolbox changed on the server. Reload the latest version before syncing again.",
    ),
  ).toBeInTheDocument();
});
