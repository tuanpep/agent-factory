import type { Toolbox } from "@xone/contracts/toolbox";

export const BUMP_RANK: Record<Toolbox.Bump, number> = {
  patch: 0,
  minor: 1,
  major: 2,
};

const BUMPS: readonly Toolbox.Bump[] = ["patch", "minor", "major"];

/** The requested bump and every higher one, in ascending order. */
export function bumpsAtOrAbove(computed: Toolbox.Bump): Toolbox.Bump[] {
  return BUMPS.filter((bump) => BUMP_RANK[bump] >= BUMP_RANK[computed]);
}

/** Applies a semver bump to an exact published version. */
export function bumpSemver(
  semver: Toolbox.SemVer,
  bump: Toolbox.Bump,
): Toolbox.SemVer {
  const [major, minor, patch] = semver.split(".").map(Number) as [
    number,
    number,
    number,
  ];
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export type FieldChange = {
  path: string;
  before: string;
  after: string;
};

/** Leaf-level differences between two toolbox specs, keyed by dotted/bracketed path. */
export function diffSpecs(
  before: Toolbox.Spec,
  after: Toolbox.Spec,
): FieldChange[] {
  const left = flatten(before);
  const right = flatten(after);
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort();
  return paths.flatMap((path) => {
    const first = left.get(path);
    const second = right.get(path);
    if (first === second) return [];
    return [
      {
        path,
        before: first ?? "(missing)",
        after: second ?? "(missing)",
      },
    ];
  });
}

export type ToolChange = {
  toolName: string;
  before: string | null;
  after: string | null;
};

/** Added, removed or changed definition hashes between two snapshot lists. */
export function diffTools(
  before: Toolbox.Snapshot[],
  after: Toolbox.Snapshot[],
): ToolChange[] {
  const left = new Map(before.map((tool) => [tool.toolName, tool.hash]));
  const right = new Map(after.map((tool) => [tool.toolName, tool.hash]));
  return [...new Set([...left.keys(), ...right.keys()])]
    .toSorted()
    .flatMap((toolName) => {
      const first = left.get(toolName) ?? null;
      const second = right.get(toolName) ?? null;
      return first === second
        ? []
        : [{ toolName, before: first, after: second }];
    });
}

export type VersionDiff = {
  spec: FieldChange[];
  tools: ToolChange[];
};

/** Spec and tool snapshot differences between an earlier version and the selected one. */
export function diffVersions(
  previous: Pick<Toolbox.VersionDetail, "spec" | "tools"> | undefined,
  current: Pick<Toolbox.VersionDetail, "spec" | "tools">,
): VersionDiff {
  if (!previous) return { spec: [], tools: [] };
  return {
    spec: diffSpecs(previous.spec, current.spec),
    tools: diffTools(previous.tools, current.tools),
  };
}

/**
 * Collapses repeated references to the same agent pinned to the same version,
 * merging their tool names in first-seen order.
 */
export function dedupeReferences(
  references: readonly Toolbox.Reference[],
): Toolbox.Reference[] {
  const byKey = new Map<string, Toolbox.Reference>();
  for (const reference of references) {
    const key = `${reference.agentID}:${reference.version}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...reference, tools: [...reference.tools] });
      continue;
    }
    const tools = [...existing.tools];
    for (const tool of reference.tools) {
      if (!tools.includes(tool)) tools.push(tool);
    }
    byKey.set(key, { ...existing, tools });
  }
  return [...byKey.values()];
}

export type RollbackImpact = {
  currentPublished: number | null;
  target: number;
  /** Agents pinned to the version a rollback replaces; they keep running that version. */
  atCurrentPublished: Toolbox.Reference[];
  /** Agents already selecting the target content version. */
  alreadyAtTarget: Toolbox.Reference[];
  /** Agents pinned to other versions; neither rollback nor publication changes them. */
  other: Toolbox.Reference[];
};

export function rollbackImpact(
  references: readonly Toolbox.Reference[],
  currentPublished: number | null,
  target: number,
): RollbackImpact {
  const unique = dedupeReferences(references);
  return {
    currentPublished,
    target,
    atCurrentPublished:
      currentPublished === target
        ? []
        : unique.filter((reference) => reference.version === currentPublished),
    alreadyAtTarget: unique.filter((reference) => reference.version === target),
    other: unique.filter(
      (reference) =>
        reference.version !== currentPublished && reference.version !== target,
    ),
  };
}

export type HashMatchState = "matches" | "different";

/** Whether the saved draft matches the published version; undefined when nothing is published. */
export function hashMatchState(detail: {
  draftHash: string;
  publishedHash: string | null;
  publishedVersion?: number | null;
}): HashMatchState | undefined {
  if (detail.publishedHash === null || detail.publishedVersion === null) {
    return undefined;
  }
  return detail.draftHash === detail.publishedHash ? "matches" : "different";
}

function flatten(
  value: unknown,
  prefix = "",
  out = new Map<string, string>(),
): Map<string, string> {
  if (Array.isArray(value)) {
    if (!value.length) out.set(prefix || "(root)", "[]");
    value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, out));
    return out;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) out.set(prefix || "(root)", "{}");
    for (const [key, item] of entries)
      flatten(item, prefix ? `${prefix}.${key}` : key, out);
    return out;
  }
  out.set(prefix || "(root)", JSON.stringify(value));
  return out;
}
