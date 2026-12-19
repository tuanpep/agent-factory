import { ToolboxManifest } from "@xone/contracts/toolbox-manifest";
import { afterEach, expect, it, vi } from "vitest";

import { manifestApi, ManifestApiError } from "./manifest-api";

const manifest = ToolboxManifest.Info.parse({
  apiVersion: "xone.dev/toolbox/v1",
  name: "orders",
  prefix: "orders",
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("imports a manifest and maps flattened server errors to fields", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        error: {
          code: "bad_request",
          message: "name: A toolbox named 'orders' already exists",
        },
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetchMock);

  await expect(manifestApi.import(manifest)).rejects.toMatchObject({
    status: 400,
    message: "name: A toolbox named 'orders' already exists",
    fields: [
      { path: ["name"], message: "A toolbox named 'orders' already exists" },
    ],
  });
  expect(fetchMock).toHaveBeenCalledWith("/api/toolboxes/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ manifest }),
  });
  expect(new ManifestApiError(400, "x")).toBeInstanceOf(Error);
});

it("exports a version as a JSON attachment", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(
    new Response('{"apiVersion":"xone.dev/toolbox/v1"}', {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="orders.json"',
      },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);

  const exported = await manifestApi.export(
    "tbx_01900000-0000-7000-8000-000000000005",
    2,
    "fallback.json",
  );

  expect(fetchMock).toHaveBeenCalledWith(
    "/api/toolboxes/tbx_01900000-0000-7000-8000-000000000005/export?version=2",
    { method: "GET", headers: { Accept: "application/json" } },
  );
  expect(exported.filename).toBe("orders.json");
  expect(await exported.blob.text()).toContain("xone.dev/toolbox/v1");
});
