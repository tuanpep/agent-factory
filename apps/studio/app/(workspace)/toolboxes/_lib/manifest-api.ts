import { Api } from "@xone/contracts/api";
import { ErrorBody } from "@xone/contracts/error";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxManifest } from "@xone/contracts/toolbox-manifest";

import { withWorkspaceQuery } from "@/app/_lib/workspace-scope";
import { fieldErrorsFromMessage, filenameFromDisposition } from "./manifest";

export type ExportedManifest = { blob: Blob; filename: string };

export class ManifestApiError extends Error {
  override name = "ManifestApiError";
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: ErrorBody.Field[],
    readonly current?: unknown,
  ) {
    super(message);
  }
}

async function readError(response: Response): Promise<ManifestApiError> {
  const parsed = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  if (!parsed.success) {
    return new ManifestApiError(
      response.status,
      `${response.status} ${response.statusText}`,
    );
  }
  const { message, fields, current } = parsed.data.error;
  const mapped =
    fields && fields.length > 0 ? fields : fieldErrorsFromMessage(message);
  return new ManifestApiError(
    response.status,
    message,
    mapped.length > 0 ? mapped : undefined,
    current,
  );
}

/** Manifest routes use the contracts paths and schemas until the shared client exposes them. */
export const manifestApi = {
  async import(manifest: ToolboxManifest.Info): Promise<Toolbox.Detail> {
    const route = Api.routes.toolbox.importManifest;
    const response = await fetch(withWorkspaceQuery(route.path), {
      method: route.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manifest }),
    });
    if (!response.ok) throw await readError(response);
    return route.response.parse(await response.json());
  },

  async export(
    id: string,
    version: number,
    fallbackName: string,
  ): Promise<ExportedManifest> {
    const route = Api.routes.toolbox.export;
    const query = new URLSearchParams({ version: String(version) });
    const response = await fetch(
      `${Api.path(route.path, { toolboxID: id })}?${query}`,
      {
        method: route.method,
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) throw await readError(response);
    return {
      blob: await response.blob(),
      filename: filenameFromDisposition(
        response.headers.get("content-disposition"),
        fallbackName,
      ),
    };
  },
};
