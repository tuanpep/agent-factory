export * as Unique from "./unique"

import type { ErrorBody } from "@xone/contracts/error"

type Field = NonNullable<NonNullable<ErrorBody.Info["error"]["fields"]>[number]>

const MESSAGES: Record<string, { path: (string | number)[]; message: string }> = {
  account_email: { path: ["email"], message: "An account with that email already exists" },
  agent_name: { path: ["name"], message: "An agent with that name already exists" },
  registry_item_name: { path: ["name"], message: "A registry item with that name already exists" },
  toolbox_name: { path: ["name"], message: "A toolbox with that name already exists" },
}

/** Maps a PostgreSQL unique-constraint violation (SQLSTATE 23505) to typed conflict fields, or undefined. */
export function fields(cause: unknown, depth = 0): Field[] | undefined {
  const violation = find(cause, depth)
  if (!violation) return undefined
  const mapped = violation.constraint ? MESSAGES[violation.constraint] : undefined
  return [mapped ?? { path: ["id"], message: "A record with that unique value already exists" }]
}

function find(cause: unknown, depth: number): { constraint?: string } | undefined {
  if (depth > 4 || !cause || typeof cause !== "object") return undefined
  const error = cause as { errno?: unknown; code?: unknown; constraint?: unknown; cause?: unknown }
  if (error.errno === "23505" || error.code === "23505")
    return { constraint: typeof error.constraint === "string" ? error.constraint : undefined }
  return find(error.cause, depth + 1)
}
