import type { Toolbox } from "@xone/contracts/toolbox";

export type VersionMode = "exact" | "tilde" | "caret";

export type ParsedSelector = {
  mode: VersionMode;
  base: string;
};

export type ResolvedVersion = {
  semver: Toolbox.SemVer;
  build: number;
  deprecatedAt: string | null;
  yankedAt: string | null;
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

const publishedOf = (versions: readonly VersionRecord[]) =>
  versions.filter((entry) => entry.status === "published");

/** Splits a stored selector into the picker mode and base value it edits. */
export function parseVersionSelector(
  selector: number | Toolbox.VersionRange,
  versions: readonly VersionRecord[] = [],
): ParsedSelector {
  if (typeof selector === "number") {
    const found = publishedOf(versions).find(
      (entry) => entry.build === selector,
    );
    return { mode: "exact", base: found?.semver ?? String(selector) };
  }
  const tilde = /^~(\d+)\.(\d+)$/.exec(selector);
  if (tilde) return { mode: "tilde", base: `${tilde[1]}.${tilde[2]}` };
  const caret = /^\^(\d+)\.(\d+)$/.exec(selector);
  if (caret) return { mode: "caret", base: `${caret[1]}.${caret[2]}` };
  return { mode: "exact", base: selector };
}

/** Formats a mode and base as the stored selector string. */
export function selectorFor(mode: VersionMode, base: string): string {
  if (mode === "tilde") return `~${base}`;
  if (mode === "caret") return `^${base}`;
  return base;
}

/** Target choices for the picker: exact semvers or major.minor bases, newest first. */
export function versionTargets(
  mode: VersionMode,
  versions: readonly VersionRecord[],
  current = "",
): string[] {
  const published = publishedOf(versions).toSorted(
    (left, right) =>
      compareSemver(right.semver, left.semver) || right.build - left.build,
  );
  const values =
    mode === "exact"
      ? [...new Set(published.map((entry) => entry.semver))]
      : [
          ...new Set(
            published.map((entry) =>
              entry.semver.split(".").slice(0, 2).join("."),
            ),
          ),
        ];
  const validCurrent =
    mode === "exact"
      ? current !== ""
      : /^\d+\.\d+$/.test(current) && current !== "";
  return validCurrent && !values.includes(current)
    ? [current, ...values]
    : values;
}

/** Picks a base when switching modes so an exact semver and a major.minor range convert cleanly. */
export function baseForMode(
  next: VersionMode,
  base: string,
  versions: readonly VersionRecord[],
): string {
  if (next === "exact") {
    const semver = parseSemver(base);
    if (semver) return base;
    const range = /^(\d+)\.(\d+)$/.exec(base);
    if (!range) return base;
    const match = publishedOf(versions)
      .toSorted(
        (left, right) =>
          compareSemver(right.semver, left.semver) || right.build - left.build,
      )
      .find((entry) => entry.semver.startsWith(`${range[1]}.${range[2]}.`));
    return match?.semver ?? `${range[1]}.${range[2]}.0`;
  }
  const full = /^(\d+)\.(\d+)\.\d+$/.exec(base);
  if (full) return `${full[1]}.${full[2]}`;
  return base;
}

/** Resolves a stored selector against published versions using the compiler's matching rules. */
export function resolveVersionSelector(
  selector: number | Toolbox.VersionRange,
  versions: readonly VersionRecord[],
): ResolvedVersion | undefined {
  const published = publishedOf(versions);
  const resolved = (entry: VersionRecord): ResolvedVersion => ({
    semver: entry.semver,
    build: entry.build,
    deprecatedAt: entry.deprecatedAt,
    yankedAt: entry.yankedAt,
  });
  const highest = (entries: readonly VersionRecord[]) =>
    entries.toSorted(
      (left, right) =>
        compareSemver(right.semver, left.semver) || right.build - left.build,
    )[0];
  if (typeof selector === "number") {
    const found = published.find((entry) => entry.build === selector);
    return found ? resolved(found) : undefined;
  }
  if (parseSemver(selector)) {
    const found = published
      .filter((entry) => entry.semver === selector)
      .toSorted((left, right) => right.build - left.build)[0];
    return found ? resolved(found) : undefined;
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
    return found ? resolved(found) : undefined;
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
    return found ? resolved(found) : undefined;
  }
  return undefined;
}

export function formatSelector(
  selector: number | Toolbox.VersionRange,
): string {
  return typeof selector === "number" ? `v${selector}` : selector;
}
