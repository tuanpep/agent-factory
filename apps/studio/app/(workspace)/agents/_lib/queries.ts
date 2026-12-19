"use client";

import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useCallback } from "react";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadAgentSpecs = () => client.agent.specs();
const loadRegistryList = () => client.registry.list();
const loadToolboxList = () => client.toolbox.list();
const loadProviderList = () => client.provider.list();

export function useAgentSpecs() {
  return useResource(Keys.agent.specs, loadAgentSpecs);
}

export function useRegistryList() {
  return useResource(Keys.registry.list(), loadRegistryList);
}

export function useToolboxList() {
  return useResource(Keys.toolbox.list, loadToolboxList);
}

export function useProviderList() {
  return useResource(Keys.provider.list, loadProviderList);
}

export function useAgent(id: string) {
  const load = useCallback(() => client.agent.get(id), [id]);
  return useResource(Keys.agent.detail(id), load);
}

export async function fetchAgent(id: string) {
  return client.agent.get(id);
}

export async function createAgent(input: AgentSpec.Input) {
  const saved = await client.agent.create(input);
  invalidateEvent("agent.saved");
  return saved;
}

export async function updateAgent(id: string, input: AgentSpec.Input) {
  const saved = await client.agent.update(id, input);
  invalidateEvent("agent.saved");
  return saved;
}

export async function removeAgent(id: string): Promise<void> {
  await client.agent.remove(id);
  invalidateEvent("agent.deleted");
}
