import type { Agent } from "@xone/agent/agent"
import type { Store } from "@xone/agent/store"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Registry } from "@xone/contracts/registry"
import type { Release as ReleaseContract } from "@xone/contracts/release"
import type { Run } from "@xone/contracts/run"
import type { Webhook } from "@xone/contracts/webhook"

import type { Builder } from "../builder"

type FieldError = AgentSpecContract.FieldError

/** What a release froze that the engine reads when a run starts, carried on its compiled agent. */
export type ReleasedAgent = Agent.Info & {
  release?: Pick<ReleaseContract.Platform, "maxTokens" | "compaction" | "toolOutputMaxChars" | "repeatLimit">
}

/** Which definition of an agent a run or session names. */
export type AgentSelector =
  | number
  | "draft"
  | {
      label?: string
      version?: number
      draft?: boolean
      /** Policy versions to keep while prompts, skills and other parts follow their live labels. */
      policyPins?: Run.PartPin[]
    }

/** A run caller that is a person, not a trigger. */
export type PersonCaller = Extract<Builder.RunCaller, { actor: Auth.Actor }>

/** When the conversation turn behind a run began; a sub-agent's run belongs to its parent's turn. */
export async function turnStart(runs: Pick<Store.Store, "get">, runID: string): Promise<string | undefined> {
  const run = await runs.get(runID)
  return run?.parentRunID ? turnStart(runs, run.parentRunID) : run?.createdAt
}

export function compileKey(id: string, version: number | "draft") {
  return `${id}:${version}`
}

/** One change the Builder tells webhook targets about. */
export interface WebhookFact {
  event: Webhook.Event
  action: Webhook.Action
  itemID: string
  kind: string
  name: string
  version: number
  label: string
  hash: string
  actor?: string
  from?: number
  reason?: string
}

export function subagentRefID(ref: AgentSpecContract.SubagentRef): string {
  return typeof ref === "string" ? ref : ref.agent
}

export function message(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

export function webhookSecretName(target: Webhook.Target) {
  return target.secretRef ?? target.secret ?? target.secretName ?? target.signingSecretRef ?? target.signingSecret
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

/** One static-check finding before it is turned into a `Registry.Check` or field error. */
export interface StaticFinding {
  level: "error" | "warning"
  path: FieldError["path"]
  message: string
}

export function toRegistryCheck(finding: StaticFinding): Registry.Check {
  return {
    level: finding.level,
    path: finding.path.map(String).join("."),
    message: finding.message,
  }
}

export function fieldErrorsFromFindings(findings: StaticFinding[]): FieldError[] {
  return findings
    .filter((finding) => finding.level === "error")
    .map((finding) => ({ path: finding.path, message: finding.message }))
}
