"use client";

import type { McpReview } from "@xone/contracts/mcp-review";
import type { Registry } from "@xone/contracts/registry";
import { useCallback, useMemo } from "react";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import {
  downloadSkillFile,
  uploadSkillFile,
  viewSkillFileText,
} from "./item-form";
import {
  registryListKey,
  registryListQuery,
  type RegistryListQuery,
} from "./list-query";

const loadCategories = () => client.registry.categories();
const loadSettings = () => client.settings.get();

export function useRegistryCategories() {
  return useResource(Keys.registry.categories, loadCategories);
}

export function useRegistryList(query: RegistryListQuery) {
  const serverQuery = useMemo(() => registryListQuery(query), [query]);
  const load = useCallback(
    () => client.registry.list(serverQuery),
    [serverQuery],
  );
  return useResource(registryListKey(query), load);
}

export function useRegistryItem(id: string) {
  const load = useCallback(() => client.registry.get(id), [id]);
  return useResource(Keys.registry.item(id), load);
}

export function useRegistryUsage(id: string) {
  const load = useCallback(() => client.registry.usage(id), [id]);
  return useResource(Keys.registry.usage(id), load);
}

export function useRegistryReviews(itemID: string | undefined) {
  const load = useCallback(
    () =>
      itemID
        ? client.registry.reviews(itemID)
        : Promise.resolve([] as McpReview.Record[]),
    [itemID],
  );
  return useResource(Keys.registry.reviews(itemID ?? "new"), load);
}

export function useSettingsInfo() {
  return useResource(Keys.settings.info, loadSettings);
}

export async function fetchRegistryItem(id: string) {
  return client.registry.get(id);
}

export async function createRegistryItem(input: Registry.Input) {
  const saved = await client.registry.create(input);
  invalidateEvent("registry.saved");
  return saved;
}

export async function updateRegistryItem(id: string, input: Registry.Input) {
  const saved = await client.registry.update(id, input);
  invalidateEvent("registry.saved");
  return saved;
}

export async function removeRegistryItem(id: string): Promise<void> {
  await client.registry.remove(id);
  invalidateEvent("registry.deleted");
}

export async function testRegistryMcp(itemID: string) {
  return client.registry.test(itemID);
}

export async function acceptRegistryReview(
  itemID: string,
  toolName: string,
  input: McpReview.AcceptInput,
) {
  const saved = await client.registry.acceptReview(itemID, toolName, input);
  invalidateEvent("registry.reviewAccepted");
  return saved;
}

export async function uploadRegistrySkillFile(
  itemID: string,
  file: { name: string; size: number; blob: Blob },
  existingNames: readonly string[],
) {
  const result = await uploadSkillFile(
    client.registry,
    itemID,
    file,
    existingNames,
  );
  if ("file" in result) invalidateEvent("registry.filesChanged");
  return result;
}

export async function viewRegistrySkillFile(itemID: string, fileID: string) {
  return viewSkillFileText(client.registry, itemID, fileID);
}

export async function downloadRegistrySkillFile(
  itemID: string,
  file: Pick<Registry.SkillFile, "id" | "name">,
) {
  return downloadSkillFile(client.registry, itemID, file);
}

export async function removeRegistrySkillFile(
  itemID: string,
  fileID: string,
): Promise<void> {
  await client.registry.removeFile(itemID, fileID);
  invalidateEvent("registry.filesChanged");
}
