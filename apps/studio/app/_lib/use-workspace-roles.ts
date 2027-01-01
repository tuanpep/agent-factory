"use client";

import { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";

export function useWorkspaceRoles() {
  const t = useTranslations("Workspace.roles");
  const label = (role: Workspace.Role) => t(role);
  return {
    label,
    options: Workspace.Role.options.map((value) => ({
      value,
      label: label(value),
    })),
  };
}
