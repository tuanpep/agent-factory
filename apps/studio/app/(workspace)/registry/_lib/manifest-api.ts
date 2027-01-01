import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { Registry } from "@xone/contracts/registry";

import { withWorkspaceQuery } from "@/app/_lib/workspace-scope";
import { fieldErrorsFromMessage, filenameFromDisposition } from "./manifest";
import type { RegistryManifestPayload } from "./manifest";

export type ExportedManifest = { blob: Blob; filename: string };

async function readError(response: Response): Promise<Client.Error> {
  const parsed = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  if (!parsed.success) {
    return new Client.Error(
      response.status,
      `${response.status} ${response.statusText}`,
    );
  }
  const { message, fields, current } = parsed.data.error;
  const mapped =
    fields && fields.length > 0 ? fields : fieldErrorsFromMessage(message);
  return new Client.Error(
    response.status,
    message,
    mapped.length > 0 ? mapped : undefined,
    current,
  );
}

/** Registry manifest routes use the contracts paths and schemas until the shared client exposes them. */
export const manifestApi = {
  async import(input: RegistryManifestPayload): Promise<Registry.Item> {
    const route = Api.routes.registry.import;
    const response = await fetch(withWorkspaceQuery(route.path), {
      method: route.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw await readError(response);
    return route.response.parse(await response.json());
  },

  async export(
    itemID: string,
    version: number | undefined,
    fallbackName: string,
  ): Promise<ExportedManifest> {
    const route = Api.routes.registry.export;
    const query =
      version === undefined
        ? ""
        : `?${new URLSearchParams({ version: String(version) })}`;
    const response = await fetch(
      `${Api.path(route.path, { itemID })}${query}`,
      {
        method: route.method,
        headers: { Accept: "*/*" },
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
