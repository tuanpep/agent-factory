"use client";

import { Registry } from "@xone/contracts/registry";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { ItemEditor } from "./item-editor";

/** Loads the item and who uses it, unless `id` is `new`, whose kind is in the query. */
export function ItemPage({ id }: { id: string }) {
  const kind = Registry.Kind.catch("policy").parse(
    useSearchParams().get("kind"),
  );
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      if (id === "new") return {};
      const [item, usage] = await Promise.all([
        client.registry.get(id),
        client.registry.usage(id),
      ]);
      const reviews =
        item.kind === "mcp" ? await client.registry.reviews(item.id) : undefined;
      return { item, usage, reviews };
    }, [id]),
  );

  return data ? (
    <ItemEditor
      key={data.item?.kind ?? kind}
      kind={data.item?.kind ?? kind}
      {...data}
      onSaved={reload}
    />
  ) : (
    <LoadState error={error} />
  );
}
