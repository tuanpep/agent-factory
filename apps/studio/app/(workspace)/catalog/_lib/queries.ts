"use client";

import { useCallback, useMemo } from "react";

import { client } from "@/app/_lib/client";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import {
  catalogToolsKey,
  catalogToolsQuery,
  type CatalogSearch,
} from "./catalog-search";

const loadCategories = () => client.catalog.categories();

export function useCatalogCategories() {
  return useResource(Keys.catalog.categories, loadCategories);
}

export function useCatalogTools(search: CatalogSearch) {
  const query = useMemo(() => catalogToolsQuery(search), [search]);
  const load = useCallback(() => client.catalog.tools(query), [query]);
  return useResource(catalogToolsKey(search), load);
}
