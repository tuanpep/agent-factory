import type { ErrorBody } from "@xone/contracts/error";

import { toIssues, type Issues } from "./issues";

/** A failed request mapped once for alerts and forms. */
export type MappedError = {
  status?: number;
  message: string;
  issues: Issues;
  /** Latest server state from a 409 conflict, in the route's response shape. */
  current?: unknown;
};

export type ConflictInfo = {
  fields: ErrorBody.Field[];
  issues: Issues;
  current?: unknown;
};

type ErrorLike = {
  status?: unknown;
  message?: unknown;
  fields?: unknown;
  current?: unknown;
};

const asErrorLike = (cause: unknown): ErrorLike | undefined =>
  cause !== null && typeof cause === "object"
    ? (cause as ErrorLike)
    : undefined;

function isField(value: unknown): value is ErrorBody.Field {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as { path?: unknown; message?: unknown };
  return (
    Array.isArray(candidate.path) &&
    candidate.path.every(
      (part) => typeof part === "string" || typeof part === "number",
    ) &&
    typeof candidate.message === "string"
  );
}

export function errorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  const message = asErrorLike(cause)?.message;
  return typeof message === "string" ? message : String(cause);
}

export function statusOf(cause: unknown): number | undefined {
  const status = asErrorLike(cause)?.status;
  return typeof status === "number" ? status : undefined;
}

export const isUnauthorized = (cause: unknown): boolean =>
  statusOf(cause) === 401;

export const isConflict = (cause: unknown): boolean => statusOf(cause) === 409;

export const isNotFound = (cause: unknown): boolean => statusOf(cause) === 404;

/** Valid field errors from a failed request, or none. */
export function fieldsOf(cause: unknown): ErrorBody.Field[] {
  const fields = asErrorLike(cause)?.fields;
  return Array.isArray(fields) ? fields.filter(isField) : [];
}

/** Field errors from a failed request as dotted-path issues. */
export function errorIssues(cause: unknown): Issues {
  return toIssues(fieldsOf(cause));
}

/** Maps any failure once: message, status, dotted issues and conflict state. */
export function mapError(cause: unknown): MappedError {
  const status = statusOf(cause);
  const current = asErrorLike(cause)?.current;
  return {
    message: errorMessage(cause),
    issues: errorIssues(cause),
    ...(status === undefined ? {} : { status }),
    ...(current === undefined ? {} : { current }),
  };
}

/** Conflict fields and latest server state from a 409, or undefined for another failure. */
export function conflictOf(cause: unknown): ConflictInfo | undefined {
  if (!isConflict(cause)) return undefined;
  const fields = fieldsOf(cause);
  const current = asErrorLike(cause)?.current;
  return {
    fields,
    issues: toIssues(fields),
    ...(current === undefined ? {} : { current }),
  };
}
