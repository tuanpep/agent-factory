import { Registry } from "@xone/contracts/registry";
import type { Settings } from "@xone/contracts/settings";

export type LabelEntry = { label: string; version: number; reserved: boolean };

export type MoveMode = "add" | "promote" | "rollback";

export type LabelNameIssue = "required" | "invalid" | "reserved";

export type LabelImpact = {
  followers: Registry.UsageEntry[];
  pins: Registry.UsageEntry[];
  otherLabels: Registry.UsageEntry[];
};

/** Labels on a versioned item; MCP servers are never labelled. */
export function labelsOf(item: Registry.Item): Registry.Labels {
  return item.kind === "mcp" ? {} : (item.labels ?? {});
}

/** Labels ordered for display: production first, custom labels next, latest last. */
export function labelEntries(labels: Registry.Labels): LabelEntry[] {
  const rank = (label: string) =>
    label === Registry.DEFAULT_LABEL ? 0 : label === Registry.LATEST ? 2 : 1;
  return Object.entries(labels)
    .map(([label, version]) => ({
      label,
      version,
      reserved: label === Registry.LATEST,
    }))
    .toSorted(
      (a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label),
    );
}

/** Registry auto-promotion is off only when explicitly disabled; the default is on. */
export const autoPromoteOff = (settings: Settings.Info | undefined): boolean =>
  settings?.registry.autoPromote === false;

/**
 * True when the item has content outside production: never published, or a newer published
 * version that production does not point at yet.
 */
export function hasUnpublishedChanges(item: Registry.Item): boolean {
  if (item.kind === "mcp") return false;
  const labels = item.labels ?? {};
  const latest = labels[Registry.LATEST];
  const production = labels[Registry.DEFAULT_LABEL];
  return (
    latest === undefined || production === undefined || latest !== production
  );
}

/** Splits agents using the item into label followers, exact pins and followers of other labels. */
export function labelImpact(
  usage: Registry.Usage | undefined,
  label: string,
): LabelImpact {
  const agents = usage?.agents ?? [];
  return {
    followers: agents.filter(
      (entry) => "label" in entry.ref && entry.ref.label === label,
    ),
    pins: agents.filter((entry) => "version" in entry.ref),
    otherLabels: agents.filter(
      (entry) => "label" in entry.ref && entry.ref.label !== label,
    ),
  };
}

/** The pair of versions a label move dialog compares; a first assignment compares with the previous version. */
export function comparisonPair(
  current: number | undefined,
  target: number,
  versions: readonly { version: number }[],
): { from: number; to: number } | undefined {
  if (current !== undefined)
    return current === target ? undefined : { from: current, to: target };
  const previous = versions.filter((entry) => entry.version < target).at(-1);
  return previous ? { from: previous.version, to: target } : undefined;
}

/** Default target version for a promote, rollback or new label dialog. */
export function defaultTargetVersion(
  mode: MoveMode,
  versions: readonly { version: number }[],
  current: number | undefined,
): number | undefined {
  if (versions.length === 0) return undefined;
  if (mode === "rollback") {
    const earlier = versions.filter(
      (entry) => current === undefined || entry.version < current,
    );
    return earlier.at(-1)?.version ?? versions[0]?.version;
  }
  if (current !== undefined) {
    const newer = versions.filter((entry) => entry.version > current);
    if (newer.length > 0) return newer.at(-1)?.version;
  }
  return versions.at(-1)?.version;
}

/** Versions a rollback may target: strictly earlier than the label's current version. */
export function rollbackTargets<T extends { version: number }>(
  versions: readonly T[],
  current: number | undefined,
): T[] {
  return versions.filter(
    (entry) => current === undefined || entry.version < current,
  );
}

/** Validates a manual label name against the contract schema with a localized issue code. */
export function parseLabelName(
  value: string,
): { label: string } | { error: LabelNameIssue } {
  const trimmed = value.trim();
  if (trimmed.length === 0) return { error: "required" };
  if (trimmed === Registry.LATEST) return { error: "reserved" };
  const parsed = Registry.Label.safeParse(trimmed);
  return parsed.success ? { label: parsed.data } : { error: "invalid" };
}

/** Builds a promote body through the contract schema, surfacing field issues. */
export function buildPromoteInput(params: {
  version: number;
  expectedVersion?: number;
  reason: string;
}): { input: Registry.PromoteInput } | { issues: Record<string, string> } {
  const reason = params.reason.trim();
  const parsed = Registry.PromoteInput.safeParse({
    version: params.version,
    ...(params.expectedVersion === undefined
      ? {}
      : { expectedVersion: params.expectedVersion }),
    ...(reason.length > 0 ? { reason } : {}),
  });
  if (parsed.success) return { input: parsed.data };
  return {
    issues: Object.fromEntries(
      parsed.error.issues.map((issue) => [
        issue.path.map(String).join(".") || "reason",
        issue.message,
      ]),
    ),
  };
}

/** Builds a deprecate body through the contract schema. */
export function buildDeprecateInput(
  reason: string,
): { input: Registry.DeprecateInput } | { issues: Record<string, string> } {
  const trimmed = reason.trim();
  const parsed = Registry.DeprecateInput.safeParse(
    trimmed.length > 0 ? { reason: trimmed } : {},
  );
  if (parsed.success) return { input: parsed.data };
  return {
    issues: Object.fromEntries(
      parsed.error.issues.map((issue) => [
        issue.path.map(String).join(".") || "reason",
        issue.message,
      ]),
    ),
  };
}
