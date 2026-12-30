import type { Agent } from "@xone/agent/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Release as ReleaseContract } from "@xone/contracts/release"

type FieldError = AgentSpecContract.FieldError

/** What a release froze that the engine reads when a run starts, carried on its compiled agent. */
export type ReleasedAgent = Agent.Info & {
  release?: Pick<ReleaseContract.Platform, "maxTokens" | "compaction" | "toolOutputMaxChars" | "repeatLimit">
}

export function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

export function isActor(value: unknown): value is Auth.Actor {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "role" in value &&
    "email" in value &&
    typeof value.id === "string" &&
    typeof value.role === "string"
  )
}

export function conflictFields(message: string): FieldError[] {
  return [{ path: ["revision"], message }]
}

export function zodErrors(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return issues.map((issue) => ({
    path: issue.path.map((part) => (typeof part === "number" ? part : String(part))),
    message: issue.message,
  }))
}

export function inUse(path: FieldError["path"], label: string, users: { name: string }[]) {
  return { errors: [{ path, message: `${label}: ${users.map((user) => user.name).join(", ")}` }] }
}

export function redactText(text: string, secrets: readonly string[]) {
  return secrets
    .filter((secret) => secret.length > 0)
    .toSorted((a, b) => b.length - a.length)
    .reduce((result, secret) => result.replaceAll(secret, "***"), text)
}
