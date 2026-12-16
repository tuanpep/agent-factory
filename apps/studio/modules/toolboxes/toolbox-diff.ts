import type { Toolbox } from "@xone/contracts/toolbox";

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
      return first === second ? [] : [{ toolName, before: first, after: second }];
    });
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
  references: Toolbox.Reference[],
  currentPublished: number | null,
  target: number,
): RollbackImpact {
  return {
    currentPublished,
    target,
    atCurrentPublished:
      currentPublished === target
        ? []
        : references.filter((reference) => reference.version === currentPublished),
    alreadyAtTarget: references.filter(
      (reference) => reference.version === target,
    ),
    other: references.filter(
      (reference) =>
        reference.version !== currentPublished && reference.version !== target,
    ),
  };
}

function flatten(
  value: unknown,
  prefix = "",
  out = new Map<string, string>(),
): Map<string, string> {
  if (Array.isArray(value)) {
    if (!value.length) out.set(prefix || "(root)", "[]");
    value.forEach((item, index) =>
      flatten(item, `${prefix}[${index}]`, out),
    );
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
