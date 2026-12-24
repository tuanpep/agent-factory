/** What Chat adds to the shared run timeline: the files it listed and what the run is doing right now. */
import type { Artifact } from "@xone/contracts/artifact";
import type { Run } from "@xone/contracts/run";
import { RunTimeline } from "@xone/contracts/run-timeline";

export type RunView = RunTimeline.Info & {
  artifacts?: Artifact.Info[];
  artifactListFailed?: boolean;
};
export type TraceItem = RunTimeline.Item;
export type ToolItem = RunTimeline.Call;

export function fromInfo(info: Run.Info): RunView {
  return RunTimeline.fromInfo(info);
}

export type Activity =
  | { kind: "thinking" }
  | { kind: "retrying"; attempt: number }
  | { kind: "running"; calls: ToolItem[] }
  | { kind: "waiting" }
  | { kind: "responding" };

/** What a run is doing now; null once it has ended. */
export function currentActivity(run: RunView): Activity | null {
  if (run.status !== "running") return null;
  if (RunTimeline.waiting(run)) return { kind: "waiting" };
  if (run.typing) return { kind: "responding" };
  const calls = RunTimeline.runningCalls(run.trace);
  if (calls.length > 0) return { kind: "running", calls };
  const last = run.trace.at(-1);
  return last?.kind === "retried"
    ? { kind: "retrying", attempt: last.attempt }
    : { kind: "thinking" };
}
