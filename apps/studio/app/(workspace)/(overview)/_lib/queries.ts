"use client";

import { client } from "@/app/_lib/client";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadAgentSpecs = () => client.agent.specs();
const loadToolboxList = () => client.toolbox.list();
const loadRegistryList = () => client.registry.list();
const loadCatalogTools = () => client.catalog.tools();
const loadPendingReviews = () => client.review.queue({ state: "pending" });

export function useOverviewAgents() {
  return useResource(Keys.agent.specs, loadAgentSpecs);
}

export function useOverviewToolboxes() {
  return useResource(Keys.toolbox.list, loadToolboxList);
}

export function useOverviewRegistry() {
  return useResource(Keys.registry.list(), loadRegistryList);
}

export function useOverviewCatalog() {
  return useResource(Keys.catalog.tools(), loadCatalogTools);
}

export function usePendingReviews() {
  return useResource(Keys.review.pending, loadPendingReviews);
}
