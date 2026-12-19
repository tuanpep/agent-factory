"use client";

import type { Auth } from "@xone/contracts/auth";

import { client } from "@/app/_lib/client";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";

const loadUsers = () => client.user.list();

export function useUsers() {
  return useResource<Auth.User[]>(Keys.user.list, loadUsers);
}

export async function createUser(input: Auth.CreateUserInput) {
  const saved = await client.user.create(input);
  invalidateEvent("user.saved");
  return saved;
}

export async function updateUser(id: string, input: Auth.UpdateUserInput) {
  const saved = await client.user.update(id, input);
  invalidateEvent("user.saved");
  return saved;
}

export async function resetUserPassword(
  id: string,
  input: Auth.ResetPasswordInput,
) {
  const saved = await client.user.resetPassword(id, input);
  invalidateEvent("user.saved");
  return saved;
}
