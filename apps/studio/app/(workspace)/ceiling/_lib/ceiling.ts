import { Registry } from "@xone/contracts/registry";

import { choices, toIssues, type Issues } from "@/app/_lib/issues";

/** Select value for the platform settings default (`{ policyID: null }`). */
export const DEFAULT_CEILING = "";

/** The Select value for a stored ceiling. */
export function ceilingValue(
  ceiling: Pick<Registry.Ceiling, "policyID"> | undefined,
): string {
  return ceiling?.policyID ?? DEFAULT_CEILING;
}

/** Validates a Select value as the ceiling input sent to the server. */
export function validateCeilingValue(
  value: string,
): { input: Registry.Ceiling } | { issues: Issues } {
  const parsed = Registry.Ceiling.safeParse({
    policyID: value === DEFAULT_CEILING ? null : value,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** True when the selected value differs from the stored ceiling. */
export function ceilingChanged(
  ceiling: Pick<Registry.Ceiling, "policyID"> | undefined,
  value: string,
): boolean {
  return ceilingValue(ceiling) !== value;
}

/** Select options: platform default first, then policies, keeping an unknown selection visible. */
export function policyOptions(
  policies: { id: string; name: string }[],
  selected: string,
  defaultLabel: string,
): { value: string; label: string }[] {
  return [
    { value: DEFAULT_CEILING, label: defaultLabel },
    ...choices(policies, selected === DEFAULT_CEILING ? [] : [selected]),
  ];
}
