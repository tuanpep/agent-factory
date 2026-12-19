import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Toolbox } from "@xone/contracts/toolbox";

export type ResolvedVersion = {
  semver: Toolbox.SemVer;
  build: number;
  deprecatedAt: string | null;
  yankedAt: string | null;
};

export type UsageEntry = {
  agentID: string;
  agentName: string;
  selector: number | Toolbox.VersionRange;
  resolution: ResolvedVersion | undefined;
  tools: string[];
};

type VersionRecord = Pick<
  Toolbox.VersionSummary,
  "semver" | "build" | "status" | "deprecatedAt" | "yankedAt"
>;

const parseSemver = (text: string): [number, number, number] | undefined => {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
};

const compareSemver = (left: string, right: string): number => {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return left.localeCompare(right);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
};

const highest = (
  versions: readonly VersionRecord[],
): VersionRecord | undefined =>
  versions.toSorted(
    (left, right) =>
      compareSemver(right.semver, left.semver) || right.build - left.build,
  )[0];

const resolvedOf = (version: VersionRecord): ResolvedVersion => ({
  semver: version.semver,
  build: version.build,
  deprecatedAt: version.deprecatedAt,
  yankedAt: version.yankedAt,
});

/** Mirrors the compiler's selector resolution against the published version list. */
export function resolveSelector(
  selector: number | Toolbox.VersionRange,
  versions: readonly VersionRecord[],
): ResolvedVersion | undefined {
  const published = versions.filter((entry) => entry.status === "published");
  if (typeof selector === "number") {
    const found = published.find((entry) => entry.build === selector);
    return found ? resolvedOf(found) : undefined;
  }
  if (parseSemver(selector)) {
    const found = published
      .filter((entry) => entry.semver === selector)
      .toSorted((left, right) => right.build - left.build)[0];
    return found ? resolvedOf(found) : undefined;
  }
  const tilde = /^~(\d+)\.(\d+)$/.exec(selector);
  if (tilde) {
    const major = Number(tilde[1]);
    const minor = Number(tilde[2]);
    const found = highest(
      published.filter((entry) => {
        if (entry.yankedAt) return false;
        const parsed = parseSemver(entry.semver);
        return (
          parsed !== undefined && parsed[0] === major && parsed[1] === minor
        );
      }),
    );
    return found ? resolvedOf(found) : undefined;
  }
  const caret = /^\^(\d+)\.(\d+)$/.exec(selector);
  if (caret) {
    const major = Number(caret[1]);
    const minor = Number(caret[2]);
    const found = highest(
      published.filter((entry) => {
        if (entry.yankedAt) return false;
        const parsed = parseSemver(entry.semver);
        if (!parsed) return false;
        if (major > 0) return parsed[0] === major && parsed[1] >= minor;
        return parsed[0] === 0 && parsed[1] === minor;
      }),
    );
    return found ? resolvedOf(found) : undefined;
  }
  return undefined;
}

/** Human text for a stored selector: legacy builds keep the `v` prefix, semver ranges stay verbatim. */
export function selectorText(selector: number | Toolbox.VersionRange): string {
  return typeof selector === "number" ? `v${selector}` : selector;
}

/** Every agent tool reference to one toolbox, with the stored selector and what it resolves to now. */
export function usageEntries(
  toolboxID: string,
  agents: readonly AgentSpec.Detail[],
  versions: readonly VersionRecord[],
): UsageEntry[] {
  return agents
    .flatMap(({ spec }) =>
      spec.tools.flatMap((tool) =>
        "toolbox" in tool && tool.toolbox === toolboxID
          ? [
              {
                agentID: spec.id,
                agentName: spec.name,
                selector: tool.version,
                resolution: resolveSelector(tool.version, versions),
                tools: tool.tools ?? [],
              },
            ]
          : [],
      ),
    )
    .toSorted(
      (left, right) =>
        left.agentName.localeCompare(right.agentName) ||
        selectorText(left.selector).localeCompare(selectorText(right.selector)),
    );
}
