"use client";

import { Select } from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { activeWorkspace, setActiveWorkspace } from "@/lib/workspace-scope";
import { sessionWorkspaces } from "@/modules/auth/client";

/** Shown only when isolation is on and the account belongs to more than one workspace. */
export function ChatWorkspaceSwitcher() {
  const t = useTranslations("Workspace");
  const [workspaces, setWorkspaces] = useState<Workspace.MembershipSummary[]>(
    [],
  );
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void sessionWorkspaces().then((listed) => {
      if (!live) return;
      setWorkspaces(listed);
      setCurrent(activeWorkspace() ?? null);
    });
    return () => {
      live = false;
    };
  }, []);

  if (workspaces.length <= 1) return null;
  return (
    <Select
      aria-label={t("switch")}
      data={workspaces.map((item) => ({ value: item.id, label: item.name }))}
      value={current}
      allowDeselect={false}
      onChange={(value) => {
        if (!value || value === current) return;
        setActiveWorkspace(value);
        setCurrent(value);
        // An open conversation belongs to the previous workspace.
        window.history.replaceState(null, "", "/");
        window.location.reload();
      }}
      w={160}
    />
  );
}
