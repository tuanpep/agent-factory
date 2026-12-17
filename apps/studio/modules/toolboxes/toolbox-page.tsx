"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { ToolboxEditor } from "./toolbox-editor";

/** Loads the toolbox draft, its versions, and the actions unless `id` is `new`. */
export function ToolboxPage({ id }: { id: string }) {
  const [generation, setGeneration] = useState(0);
  const pendingReload = useRef(false);
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      if (id === "new") return { versions: [], reviews: [] };
      const [detail, versions, reviews] = await Promise.all([
        client.toolbox.get(id),
        client.toolbox.versions(id),
        client.toolbox.reviews(id),
      ]);
      return { detail, versions, reviews };
    }, [id]),
  );
  useEffect(() => {
    if (!pendingReload.current || !data) return;
    pendingReload.current = false;
    setGeneration((value) => value + 1);
  }, [data]);
  const reloadFresh = useCallback(() => {
    pendingReload.current = true;
    reload();
  }, [reload]);

  return data ? (
    <ToolboxEditor
      key={`${id}:${generation}`}
      {...data}
      onSaved={reload}
      onReload={reloadFresh}
    />
  ) : (
    <LoadState error={error} />
  );
}
