import { Api } from "@xone/contracts/api";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import { Registry } from "@xone/contracts/registry";
import type { z } from "zod";

export type PartKind = "prompt" | "skill" | "policy";

export type PartRefOf<K extends PartKind> = K extends "prompt"
  ? AgentSpec.PromptRef
  : K extends "skill"
    ? AgentSpec.SkillRef
    : AgentSpec.PolicyRef;

export const partID = (ref: AgentSpec.PartRef): string =>
  typeof ref === "string"
    ? ref
    : "prompt" in ref
      ? ref.prompt
      : "skill" in ref
        ? ref.skill
        : ref.policy;

export const isPinned = (
  ref: AgentSpec.PartRef,
): ref is Extract<AgentSpec.PartRef, { version: number }> =>
  typeof ref !== "string" && "version" in ref;

/** Label followed by a ref, or `production` for a bare ID. Undefined for an exact pin. */
export const labelOf = (ref: AgentSpec.PartRef): string | undefined => {
  if (typeof ref === "string") return Registry.DEFAULT_LABEL;
  return "label" in ref ? ref.label : undefined;
};

export const itemLabels = (
  item: Registry.Item | undefined,
): Registry.Labels => {
  if (!item || item.kind === "mcp") return {};
  return "labels" in item && item.labels ? item.labels : {};
};

export const productionVersion = (
  item: Registry.Item | undefined,
): number | undefined => itemLabels(item)[Registry.DEFAULT_LABEL];

/** The version a ref points at now: the label pointer, or the pinned number. */
export const resolvedVersion = (
  ref: AgentSpec.PartRef,
  item: Registry.Item | undefined,
): number | null => {
  if (isPinned(ref)) return ref.version;
  const label = labelOf(ref);
  if (!label) return null;
  return itemLabels(item)[label] ?? null;
};

/** Newer production version for a pin, or undefined when the pin is current. */
export const availableVersion = (
  ref: AgentSpec.PartRef,
  item: Registry.Item | undefined,
): number | undefined => {
  if (!isPinned(ref)) return undefined;
  const production = productionVersion(item);
  return production !== undefined && production > ref.version
    ? production
    : undefined;
};

export type PartRefStatus =
  | {
      mode: "label";
      label: string;
      resolved: number | null;
      /** False until the item detail has loaded, so an unknown label is not shown as missing. */
      known: boolean;
    }
  | { mode: "pin"; version: number; available?: number };

export function partRefStatus(
  ref: AgentSpec.PartRef,
  item: Registry.Item | undefined,
): PartRefStatus {
  if (isPinned(ref)) {
    const available = availableVersion(ref, item);
    return {
      mode: "pin",
      version: ref.version,
      ...(available === undefined ? {} : { available }),
    };
  }
  return {
    mode: "label",
    label: labelOf(ref) ?? Registry.DEFAULT_LABEL,
    resolved: resolvedVersion(ref, item),
    known: item !== undefined,
  };
}

/** A ref that follows `label`; `production` uses the bare ID form. */
export function labelRef<K extends PartKind>(
  kind: K,
  id: string,
  label = Registry.DEFAULT_LABEL,
): PartRefOf<K> {
  if (label === Registry.DEFAULT_LABEL) return id as PartRefOf<K>;
  if (kind === "prompt") return { prompt: id, label } as PartRefOf<K>;
  if (kind === "skill") return { skill: id, label } as PartRefOf<K>;
  return { policy: id, label } as PartRefOf<K>;
}

export function versionRef<K extends PartKind>(
  kind: K,
  id: string,
  version: number,
): PartRefOf<K> {
  if (kind === "prompt") return { prompt: id, version } as PartRefOf<K>;
  if (kind === "skill") return { skill: id, version } as PartRefOf<K>;
  return { policy: id, version } as PartRefOf<K>;
}

/** The version a newly added policy pins: production when set, else the newest published version. */
export const defaultPolicyPin = (
  item: Registry.Item | undefined,
): number | undefined => {
  const labels = itemLabels(item);
  return labels[Registry.DEFAULT_LABEL] ?? labels[Registry.LATEST];
};

export const replaceRefAt = <T extends AgentSpec.PartRef>(
  refs: readonly T[],
  index: number,
  next: T,
): T[] => refs.map((ref, at) => (at === index ? next : ref));

export const pinAllRefs = (
  refs: readonly AgentSpec.PartRef[],
  itemID: string,
  version: number,
  kind: PartKind,
): AgentSpec.PartRef[] =>
  refs.map((ref) =>
    partID(ref) === itemID ? versionRef(kind, itemID, version) : ref,
  );

export function diffValueText(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value, null, 2) ?? String(value);
}

async function request<T>(
  url: string,
  schema: z.ZodType<T>,
  normalize: (value: unknown) => unknown = (value) => value,
): Promise<T> {
  const response = await fetch(url);
  if (response.ok) return schema.parse(normalize(await response.json()));
  const body = ErrorBody.Info.safeParse(
    await response.json().catch(() => undefined),
  );
  throw new Client.Error(
    response.status,
    body.success
      ? body.data.error.message
      : `${response.status} ${response.statusText}`,
  );
}

/** Server diffs omit `before`/`after` keys for added or removed fields; restore them as undefined. */
function normalizeDiff(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const fields = (value as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return value;
  return {
    ...value,
    fields: fields.map((field) => {
      if (field === null || typeof field !== "object" || Array.isArray(field)) {
        return field;
      }
      const { path, before, after } = field as Record<string, unknown>;
      return { path, before, after };
    }),
  };
}

export function fetchPartVersions(
  itemID: string,
): Promise<Registry.VersionSummary[]> {
  const route = Api.routes.registry.versions;
  return request(Api.path(route.path, { itemID }), route.response);
}

export function fetchPartDiff(
  itemID: string,
  from: number,
  to: number,
): Promise<Registry.Diff> {
  const route = Api.routes.registry.diff;
  return request(
    Api.path(route.path, { itemID, from: String(from), to: String(to) }),
    route.response,
    normalizeDiff,
  );
}
