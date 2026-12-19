import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";

import { conflictOf } from "@/app/_lib/errors";
import { type Issues, toIssues } from "@/app/_lib/issues";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";

export const BUMPS = ["major", "minor", "patch", "none"] as const;
export type Bump = (typeof BUMPS)[number];

const BUMP_RANK: Record<Bump, number> = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
};

function raise(current: Bump, next: Bump): Bump {
  return BUMP_RANK[next] > BUMP_RANK[current] ? next : current;
}

/** Stable JSON with sorted object keys, so equal contents compare equal regardless of key order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => [key, sortValue(record[key])]),
  );
}

function same(left: unknown, right: unknown): boolean {
  return stableJson(left) === stableJson(right);
}

/**
 * Computes the semver bump implied by a definition diff, following the
 * contribution proposal: breaking definition changes are major, added tools or
 * relaxed requirements are minor, and descriptive edits are patch.
 */
export function classifyBump(before: Toolbox.Spec, after: Toolbox.Spec): Bump {
  if (same(before, after)) return "none";
  let bump: Bump = "patch";
  if (before.prefix !== after.prefix) bump = raise(bump, "major");
  if (before.sources.length !== after.sources.length) return "major";
  before.sources.forEach((source, index) => {
    bump = raise(bump, compareSources(source, after.sources[index]));
  });
  if (!same(before.tests ?? [], after.tests ?? [])) {
    bump = raise(bump, "patch");
  }
  return bump;
}

function compareSources(
  before: Toolbox.ToolboxSourceRef | undefined,
  after: Toolbox.ToolboxSourceRef | undefined,
): Bump {
  if (!before || !after) return "major";
  if (before.type !== after.type) return "major";
  if (before.id !== after.id) return "major";
  if (before.type === "native" && after.type === "native") {
    return compareNativeSource(before, after);
  }
  if (before.type === "api" && after.type === "api") {
    return compareApiSource(before, after);
  }
  return "major";
}

function compareNativeSource(
  before: Toolbox.NativeSource,
  after: Toolbox.NativeSource,
): Bump {
  let bump: Bump = "patch";
  const beforeTools = new Set(before.tools);
  const afterTools = new Set(after.tools);
  if ([...beforeTools].some((tool) => !afterTools.has(tool))) {
    bump = raise(bump, "major");
  }
  if ([...afterTools].some((tool) => !beforeTools.has(tool))) {
    bump = raise(bump, "minor");
  }
  if (!same(before.allowHosts, after.allowHosts)) bump = "major";
  return bump;
}

function compareApiSource(
  before: Toolbox.ApiSource,
  after: Toolbox.ApiSource,
): Bump {
  let bump: Bump = "patch";
  if (originOf(before.baseUrl) !== originOf(after.baseUrl)) bump = "major";
  else if (basePathOf(before.baseUrl) !== basePathOf(after.baseUrl)) {
    bump = raise(bump, "major");
  }
  if (!same(before.credentials, after.credentials)) bump = raise(bump, "major");
  if (!same(before.allowHosts, after.allowHosts)) bump = raise(bump, "major");
  if (!same(before.limits, after.limits)) bump = raise(bump, "patch");

  const beforeOps = new Map(
    before.operations.map((operation) => [operation.name, operation]),
  );
  const afterOps = new Map(
    after.operations.map((operation) => [operation.name, operation]),
  );
  for (const name of beforeOps.keys()) {
    if (!afterOps.has(name)) bump = raise(bump, "major");
  }
  for (const [name, afterOperation] of afterOps) {
    const beforeOperation = beforeOps.get(name);
    if (!beforeOperation) {
      bump = raise(bump, "minor");
      continue;
    }
    bump = raise(bump, compareOperation(beforeOperation, afterOperation));
  }
  return bump;
}

const RISK_RANK: Record<Toolbox.Risk, number> = {
  read: 0,
  write: 1,
  destructive: 2,
};

function compareOperation(
  before: Toolbox.HttpOperation,
  after: Toolbox.HttpOperation,
): Bump {
  let bump: Bump = "patch";
  if (before.method !== after.method || before.path !== after.path) {
    bump = raise(bump, "major");
  }
  if (before.risk !== after.risk) {
    bump = raise(
      bump,
      RISK_RANK[after.risk] > RISK_RANK[before.risk] ? "major" : "minor",
    );
  }
  if (!same(before.fixed, after.fixed)) bump = raise(bump, "major");
  if (!same(before.parameters, after.parameters)) {
    bump = raise(bump, compareSchema(before.parameters, after.parameters));
  }
  bump = raise(bump, compareResponse(before.response, after.response));
  return bump;
}

function compareResponse(
  before: Toolbox.ResponseSpec,
  after: Toolbox.ResponseSpec,
): Bump {
  let bump: Bump = "patch";
  const beforeSelect = before.select;
  const afterSelect = after.select;
  if (!same(beforeSelect, afterSelect)) {
    if (beforeSelect === undefined) bump = raise(bump, "major");
    else if (afterSelect === undefined) bump = raise(bump, "patch");
    else if (beforeSelect.some((field) => !afterSelect.includes(field))) {
      bump = raise(bump, "major");
    } else if (afterSelect.some((field) => !beforeSelect.includes(field))) {
      bump = raise(bump, "minor");
    }
  }
  if (
    before.maxBytes !== undefined &&
    after.maxBytes !== undefined &&
    after.maxBytes < before.maxBytes
  ) {
    bump = raise(bump, "major");
  }
  return bump;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function compareSchema(before: unknown, after: unknown): Bump {
  if (!isRecord(before) || !isRecord(after)) return "major";
  let bump: Bump = "patch";
  const beforeProps = isRecord(before.properties) ? before.properties : {};
  const afterProps = isRecord(after.properties) ? after.properties : {};
  const beforeRequired = stringArray(before.required);
  const afterRequired = stringArray(after.required);

  for (const name of Object.keys(beforeProps)) {
    if (!Object.hasOwn(afterProps, name)) bump = raise(bump, "major");
  }
  for (const name of Object.keys(afterProps)) {
    if (!Object.hasOwn(beforeProps, name)) {
      bump = raise(bump, afterRequired.includes(name) ? "major" : "minor");
    }
  }
  for (const name of afterRequired) {
    if (!beforeRequired.includes(name) && Object.hasOwn(beforeProps, name)) {
      bump = raise(bump, "major");
    }
  }
  for (const name of beforeRequired) {
    if (!afterRequired.includes(name) && Object.hasOwn(afterProps, name)) {
      bump = raise(bump, "minor");
    }
  }
  for (const name of Object.keys(beforeProps)) {
    if (!Object.hasOwn(afterProps, name)) continue;
    bump = raise(bump, compareProperty(beforeProps[name], afterProps[name]));
  }
  if (
    before.additionalProperties !== after.additionalProperties &&
    after.additionalProperties === false
  ) {
    bump = raise(bump, "major");
  }
  return bump;
}

function compareProperty(before: unknown, after: unknown): Bump {
  if (!isRecord(before) || !isRecord(after)) return "major";
  let bump: Bump = "patch";
  if (before.type !== after.type) {
    bump = raise(bump, "major");
    return bump;
  }
  const beforeEnum = Array.isArray(before.enum) ? before.enum : undefined;
  const afterEnum = Array.isArray(after.enum) ? after.enum : undefined;
  if (!same(beforeEnum, afterEnum)) {
    if (!afterEnum) bump = raise(bump, "minor");
    else if (!beforeEnum) bump = raise(bump, "major");
    else {
      const removed = beforeEnum.some(
        (value) => !afterEnum.some((next) => same(value, next)),
      );
      const added = afterEnum.some(
        (value) => !beforeEnum.some((prev) => same(value, prev)),
      );
      if (removed) bump = raise(bump, "major");
      else if (added) bump = raise(bump, "minor");
    }
  }
  const beforeKeys = new Set(Object.keys(before));
  const afterKeys = new Set(Object.keys(after));
  const changedKeys = new Set([...beforeKeys, ...afterKeys]);
  for (const key of changedKeys) {
    if (key === "type" || key === "enum") continue;
    if (same(before[key], after[key])) continue;
    if (key === "description" || key === "title") {
      bump = raise(bump, "patch");
      continue;
    }
    bump = raise(bump, "minor");
  }
  return bump;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function originOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return baseUrl;
  }
}

function basePathOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).pathname;
  } catch {
    return "";
  }
}

function trimmedNote(note: string): { note?: string } {
  const trimmed = note.trim();
  return trimmed ? { note: trimmed } : {};
}

export function openChangeInput(
  baseVersion: number,
  title: string,
  description: string,
): { input: Toolbox.OpenChangeInput } | { issues: Issues } {
  const cleanTitle = title.trim();
  const cleanDescription = description.trim();
  const parsed = Toolbox.OpenChangeInput.safeParse({
    baseVersion,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanDescription ? { description: cleanDescription } : {}),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/**
 * Builds an edit payload for a change request. `UpdateChangeInput` carries the
 * toolbox description in the same field as the change request description, so
 * the spec's description is only sent when it actually changed; otherwise a
 * title or definition edit would silently overwrite the change description.
 */
export function updateChangeInput(
  spec: unknown,
  expectedRevision: number,
  title: string,
  originalSpecDescription: string,
): { input: Toolbox.UpdateChangeInput } | { issues: Issues } {
  const cleanTitle = title.trim();
  const { description: specDescription, ...specFields } = isRecord(spec)
    ? spec
    : {};
  const cleanDescription =
    typeof specDescription === "string" ? specDescription.trim() : undefined;
  const parsed = Toolbox.UpdateChangeInput.safeParse({
    ...specFields,
    ...(specDescription !== undefined && typeof specDescription !== "string"
      ? { description: specDescription }
      : {}),
    expectedRevision,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    ...(cleanDescription && cleanDescription !== originalSpecDescription.trim()
      ? { description: cleanDescription }
      : {}),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function submitChangeInput(
  note: string,
  expectedRevision: number,
): { input: ToolboxReview.ChangeSubmitInput } | { issues: Issues } {
  const parsed = ToolboxReview.ChangeSubmitInput.safeParse({
    ...trimmedNote(note),
    expectedRevision,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function decideChangeInput(
  note: string,
  expectedRevision: number,
): { input: ToolboxReview.ChangeDecideInput } | { issues: Issues } {
  const parsed = ToolboxReview.ChangeDecideInput.safeParse({
    ...trimmedNote(note),
    expectedRevision,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function rebaseChangeInput(
  expectedRevision: number,
): { input: ToolboxReview.ChangeRebaseInput } | { issues: Issues } {
  const parsed = ToolboxReview.ChangeRebaseInput.safeParse({
    expectedRevision,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** A review bound to an older revision of the same change request. */
export function reviewStale(
  change: Pick<Toolbox.ChangeRequest, "revision" | "review">,
): boolean {
  const revision = change.review?.revision;
  return revision !== undefined && revision !== change.revision;
}

/** Maintainers other than the author, and any admin, may decide a change request. */
export function canDecideChange(
  user: RoleUser,
  change: Pick<Toolbox.ChangeRequest, "authorID">,
  maintainers: readonly string[],
): boolean {
  if (isAdmin(user)) return true;
  return maintainers.includes(user.id) && change.authorID !== user.id;
}

export function canEditChange(
  user: RoleUser,
  change: Pick<Toolbox.ChangeRequest, "authorID" | "state">,
): boolean {
  return (
    change.authorID === user.id &&
    change.state !== "approved" &&
    change.state !== "superseded"
  );
}

export function canRebaseChange(
  user: RoleUser,
  change: Pick<Toolbox.ChangeRequest, "authorID" | "state">,
  maintainers: readonly string[],
): boolean {
  if (change.state === "approved" || change.state === "superseded") {
    return false;
  }
  return (
    change.authorID === user.id ||
    isAdmin(user) ||
    maintainers.includes(user.id)
  );
}

/** Parses a 409 change-request conflict, whose `current` is the latest change request. */
export function changeConflictFromFailure(cause: unknown):
  | {
      issues: Issues;
      current?: Toolbox.ChangeRequest;
    }
  | undefined {
  const info = conflictOf(cause);
  if (!info) return undefined;
  const parsed = Toolbox.ChangeRequest.safeParse(info.current);
  return {
    issues: info.issues,
    ...(parsed.success ? { current: parsed.data } : {}),
  };
}
