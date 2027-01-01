import type { Settings } from "@xone/contracts/settings";

type Quotas = Settings.Info["quotas"];

/** What a limit is set on: a default, the company, or one team, person or agent. */
export type Target =
  | { kind: "company" }
  | { kind: "user" }
  | { kind: "agent" }
  | { kind: "teams" | "users" | "agents"; id: string };

export function limitOf(quotas: Quotas, target: Target): Settings.Quota {
  if ("id" in target) return quotas[target.kind]?.[target.id] ?? {};
  return quotas[target.kind] ?? {};
}

/** The quotas with one limit replaced. An empty limit removes an exception. */
export function withLimit(
  quotas: Quotas,
  target: Target,
  limit: Settings.Quota,
): Quotas {
  if (!("id" in target)) return { ...quotas, [target.kind]: limit };
  const { [target.id]: _, ...rest } = quotas[target.kind] ?? {};
  const set = limit.daily !== undefined || limit.monthly !== undefined;
  return {
    ...quotas,
    [target.kind]: set ? { ...rest, [target.id]: limit } : rest,
  };
}

/** A number field's value as a limit: blank means none. */
export function amount(value: number | string) {
  return value === "" ? undefined : Number(value);
}
