import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { z } from "zod";

type Route = { method: string; path: string };

async function call<T>(
  route: Route,
  params: Record<string, string>,
  schema: z.ZodType<T>,
): Promise<T> {
  const response = await fetch(Api.path(route.path, params), {
    method: route.method,
  });
  if (response.ok) return schema.parse(await response.json());
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  );
}

/** Compares two stored versions through the version diff route. */
export function diff(
  toolboxID: string,
  from: number,
  to: number,
): Promise<Toolbox.Diff> {
  const route = Api.routes.toolbox.diff;
  return call(
    route,
    { toolboxID, from: String(from), to: String(to) },
    route.response,
  );
}

/** Marks a published version deprecated; resolves to the updated snapshot. */
export function deprecateVersion(
  toolboxID: string,
  version: number,
): Promise<Toolbox.VersionDetail> {
  const route = Api.routes.toolbox.deprecate;
  return call(route, { toolboxID, version: String(version) }, route.response);
}

/** Clears the deprecated flag from a published version. */
export function undeprecateVersion(
  toolboxID: string,
  version: number,
): Promise<Toolbox.VersionDetail> {
  const route = Api.routes.toolbox.undeprecate;
  return call(route, { toolboxID, version: String(version) }, route.response);
}

/** Marks a published version yanked so ranges stop resolving to it. */
export function yankVersion(
  toolboxID: string,
  version: number,
): Promise<Toolbox.VersionDetail> {
  const route = Api.routes.toolbox.yank;
  return call(route, { toolboxID, version: String(version) }, route.response);
}
