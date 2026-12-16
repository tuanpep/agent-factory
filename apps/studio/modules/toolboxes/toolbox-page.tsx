"use client";

import { useCallback } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { ToolboxEditor } from "./toolbox-editor";

/** Loads the toolbox draft, its versions, and the actions unless `id` is `new`. */
export function ToolboxPage({ id }: { id: string }) {
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      if (id === "new") return { versions: [] };
      const [detail, versions] = await Promise.all([
        client.toolbox.get(id),
        client.toolbox.versions(id),
      ]);
      return { detail, versions };
    }, [id]),
  );

  return data ? (
    <ToolboxEditor {...data} onSaved={reload} />
  ) : (
    <LoadState error={error} />
  );
}
