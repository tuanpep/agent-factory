import { Registry } from "@xone/contracts/registry";

export type ReleaseState =
  | { status: "new" }
  | { status: "unpublished"; action: "publish" }
  /** Agents take a guardrail's latest version, whatever its labels say. */
  | { status: "latest"; latest: number }
  | { status: "live"; live: number }
  | { status: "pending"; live: number; latest: number; action: "makeLive" }
  | { status: "notLive"; latest: number; action: "makeLive" };

/** What is published and live for a library item, and the release step it is waiting on. */
export function releaseState(
  item: { kind: Registry.Kind; labels?: Record<string, number> } | undefined,
): ReleaseState {
  if (!item) return { status: "new" };
  const latest = item.labels?.[Registry.LATEST];
  const live = item.labels?.[Registry.DEFAULT_LABEL];
  if (item.kind === "guardrail" && latest !== undefined)
    return { status: "latest", latest };
  if (latest === undefined) {
    return live === undefined
      ? { status: "unpublished", action: "publish" }
      : { status: "live", live };
  }
  if (live === undefined)
    return { status: "notLive", latest, action: "makeLive" };
  return live === latest
    ? { status: "live", live }
    : { status: "pending", live, latest, action: "makeLive" };
}

/** Which statement of the effect of publishing applies: see Releases in the root README. */
export function releaseEffect(
  kind: Registry.Kind,
  ceiling: boolean | undefined,
): "guardrail" | "ceiling" | "default" {
  if (kind === "guardrail") return "guardrail";
  return ceiling ? "ceiling" : "default";
}
