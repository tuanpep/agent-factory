import type { Permission } from "@xone/contracts/permission";

/**
 * Stored platform permissions still allow every tool by wildcard. That predates fail-closed effect defaults
 * (read allow, idempotent/unsafe ask), so Studio warns admins to review and tighten it.
 */
export function hasPermissiveWildcard(permission: Permission.Ruleset): boolean {
  const wildcard = permission["*"];
  if (wildcard === undefined) return false;
  return typeof wildcard === "string"
    ? wildcard === "allow"
    : Object.values(wildcard).includes("allow");
}
