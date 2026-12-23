export * as FollowUp from "./follow-up"

/**
 * What a message written in a session does, the rule `POST /api/runs` and `POST /api/runs/:runID/input` apply. While
 * the latest run is going, plain text joins that run. Files and typed inputs cannot, so they wait for it to end.
 */
export function route(input: { running: boolean; files?: number; inputs?: boolean }): "start" | "queue" | "wait" {
  if (!input.running) return "start"
  return input.files || input.inputs ? "wait" : "queue"
}
