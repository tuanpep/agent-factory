import { Toolbox } from "@xone/contracts/toolbox";

import { type Issues, toIssues } from "@/app/_lib/issues";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";
import { mayBuild } from "@/app/_lib/workspace-scope";

export function maintainersInput(
  maintainerIDs: readonly string[],
  visibility: Toolbox.Visibility,
): { input: Toolbox.MaintainersInput } | { issues: Issues } {
  const parsed = Toolbox.MaintainersInput.safeParse({
    maintainers: [
      ...new Set(maintainerIDs.map((id) => id.trim()).filter(Boolean)),
    ],
    visibility,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function canMaintainToolbox(
  user: RoleUser,
  detail: Pick<Toolbox.Detail, "ownerID" | "maintainers">,
): boolean {
  if (isAdmin(user)) return true;
  if (!mayBuild(user)) return false;
  if (detail.maintainers?.some((entry) => entry.id === user.id)) return true;
  return detail.ownerID !== null && detail.ownerID === user.id;
}

export function maintainerIDsOf(
  detail: Pick<Toolbox.Detail, "ownerID" | "maintainers">,
): string[] {
  if (detail.maintainers && detail.maintainers.length > 0) {
    return detail.maintainers.map((entry) => entry.id);
  }
  return detail.ownerID === null ? [] : [detail.ownerID];
}

export function forkDefaults(spec: Pick<Toolbox.Spec, "name" | "prefix">): {
  name: string;
  prefix: string;
} {
  const prefix = `${spec.prefix}-fork`.slice(0, 24).replace(/-+$/, "");
  return {
    name: `${spec.name}-fork`,
    prefix: prefix || "fork",
  };
}

export function forkInput(values: {
  name: string;
  prefix: string;
  description: string;
  version?: number;
}): { input: Toolbox.ForkInput } | { issues: Issues } {
  const parsed = Toolbox.ForkInput.safeParse({
    name: values.name.trim(),
    prefix: values.prefix.trim(),
    description: values.description.trim(),
    ...(values.version === undefined ? {} : { version: values.version }),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
