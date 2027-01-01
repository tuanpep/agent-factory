"use client";

import { Select } from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { activeWorkspace, openWorkspace } from "@/app/_lib/workspace-scope";

const DETAIL =
  /^\/(agents|toolboxes|registry|knowledge|connections)\/[^/]+|^\/audit\/runs\/[^/]+/;

export function WorkspaceSwitcher({
  workspaces,
  full = false,
}: {
  workspaces: readonly Workspace.MembershipSummary[];
  full?: boolean;
}) {
  const t = useTranslations("Workspace");
  const [current, setCurrent] = useState(() => activeWorkspace() ?? null);

  if (workspaces.length <= 1) return null;
  return (
    <Select
      aria-label={t("switch")}
      label={full ? t("switch") : undefined}
      data={workspaces.map((item) => ({ value: item.id, label: item.name }))}
      value={current}
      allowDeselect={false}
      onChange={(value) => {
        if (!value || value === current) return;
        setCurrent(value);
        // A detail page belongs to the previous workspace, so open its list.
        const detail = DETAIL.exec(window.location.pathname)?.[0];
        openWorkspace(value, detail?.slice(0, detail.lastIndexOf("/")));
      }}
      w={full ? "100%" : 180}
    />
  );
}
