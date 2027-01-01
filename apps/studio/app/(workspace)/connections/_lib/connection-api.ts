import { Api } from "@xone/contracts/api";
import { Client } from "@xone/contracts/client";
import { Connection } from "@xone/contracts/connection";
import { ErrorBody } from "@xone/contracts/error";

import { withWorkspaceQuery } from "@/app/_lib/workspace-scope";

type Route = { method: string; path: string };
type Init = { params?: Record<string, string>; body?: unknown };

async function send(route: Route, init: Init = {}) {
  const response = await fetch(
    withWorkspaceQuery(Api.path(route.path, init.params)),
    {
      method: route.method,
      headers:
        init.body === undefined
          ? undefined
          : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    },
  );
  if (response.ok) return response;
  const parsed = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    parsed.success
      ? parsed.data.error.message
      : `${response.status} ${response.statusText}`,
    parsed.success ? parsed.data.error.fields : undefined,
    parsed.success ? parsed.data.error.current : undefined,
  );
}

/**
 * Connections routes read directly from `Api.routes`. The shared contracts client does not expose them yet, so the
 * Studio page keeps a small typed wrapper here while still using the contracts' paths and response schemas.
 */
export const connectionApi = {
  list: async () => {
    const response = await send(Api.routes.connection.list);
    return Api.routes.connection.list.response.parse(await response.json());
  },
  get: async (connectionID: string) => {
    const response = await send(Api.routes.connection.get, {
      params: { connectionID },
    });
    return Api.routes.connection.get.response.parse(await response.json());
  },
  create: async (input: Connection.CreateInput) => {
    const response = await send(Api.routes.connection.create, { body: input });
    return Api.routes.connection.create.response.parse(await response.json());
  },
  update: async (connectionID: string, input: Connection.UpdateInput) => {
    const response = await send(Api.routes.connection.update, {
      params: { connectionID },
      body: input,
    });
    return Api.routes.connection.update.response.parse(await response.json());
  },
  remove: async (connectionID: string) => {
    await send(Api.routes.connection.remove, { params: { connectionID } });
  },
  oauthStart: async (input: Connection.OAuthStartInput) => {
    const response = await send(Api.routes.connection.oauthStart, {
      body: input,
    });
    return Api.routes.connection.oauthStart.response.parse(
      await response.json(),
    );
  },
};
