"use client";

import type { OpenApi } from "@xone/contracts/openapi";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useCallback } from "react";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadToolboxList = () => client.toolbox.list();
const loadSecrets = () => client.secret.list();

export function useToolboxList() {
  return useResource(Keys.toolbox.list, loadToolboxList);
}

export function useSecretList() {
  return useResource(Keys.secret.list, loadSecrets);
}

export function useToolbox(id: string) {
  const load = useCallback(() => client.toolbox.get(id), [id]);
  return useResource(Keys.toolbox.detail(id), load);
}

export function useToolboxVersions(id: string) {
  const load = useCallback(() => client.toolbox.versions(id), [id]);
  return useResource(Keys.toolbox.versions(id), load);
}

export function useToolboxReviews(id: string) {
  const load = useCallback(() => client.toolbox.reviews(id), [id]);
  return useResource(Keys.toolbox.reviews(id), load);
}

export function useToolboxVersion(id: string, version: number | undefined) {
  const load = useCallback(async () => {
    if (version === undefined) return undefined;
    const [loaded, previous] = await Promise.all([
      client.toolbox.version(id, version),
      version > 1
        ? client.toolbox.version(id, version - 1)
        : Promise.resolve(undefined),
    ]);
    return { version: loaded, previous };
  }, [id, version]);
  return useResource(Keys.toolbox.version(id, version ?? "none"), load);
}

export async function createToolbox(input: Toolbox.Input) {
  const saved = await client.toolbox.create(input);
  invalidateEvent("toolbox.saved");
  return saved;
}

export async function updateToolbox(id: string, input: Toolbox.UpdateInput) {
  const saved = await client.toolbox.update(id, input);
  invalidateEvent("toolbox.saved");
  return saved;
}

export async function removeToolbox(id: string): Promise<void> {
  await client.toolbox.remove(id);
  invalidateEvent("toolbox.deleted");
}

export async function validateToolbox(id: string) {
  return client.toolbox.validate(id);
}

export async function fetchToolboxVersion(id: string, version: number) {
  return client.toolbox.version(id, version);
}

export async function previewToolboxImport(
  toolboxID: string,
  input: Pick<OpenApi.Input, "document">,
) {
  return client.toolbox.import(toolboxID, input);
}

export async function applyToolboxImport(
  toolboxID: string,
  input: OpenApi.Input,
) {
  const result = await client.toolbox.import(toolboxID, input);
  invalidateEvent("toolbox.saved");
  return result;
}

export async function testToolbox(
  id: string,
  input: Parameters<typeof client.toolbox.test>[1],
) {
  return client.toolbox.test(id, input);
}

export async function publishToolbox(id: string, input: Toolbox.PublishInput) {
  const saved = await client.toolbox.publish(id, input);
  invalidateEvent("toolbox.published");
  return saved;
}

export async function submitToolboxReview(
  id: string,
  input: ToolboxReview.SubmitInput,
) {
  const saved = await client.toolbox.submit(id, input);
  invalidateEvent("toolbox.reviewSubmitted");
  return saved;
}

export async function approveToolboxReview(
  id: string,
  reviewID: string,
  input: ToolboxReview.DecideInput,
) {
  const saved = await client.toolbox.approve(id, reviewID, input);
  invalidateEvent("toolbox.reviewDecided");
  return saved;
}

export async function rejectToolboxReview(
  id: string,
  reviewID: string,
  input: ToolboxReview.DecideInput,
) {
  const saved = await client.toolbox.reject(id, reviewID, input);
  invalidateEvent("toolbox.reviewDecided");
  return saved;
}

export async function rollbackToolbox(
  id: string,
  input: Toolbox.RollbackInput,
) {
  const saved = await client.toolbox.rollback(id, input);
  invalidateEvent("toolbox.rolledBack");
  return saved;
}

export function refreshToolboxData(): void {
  invalidateEvent("toolbox.saved");
}
