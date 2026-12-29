"use client";

import { Select } from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { activeWorkspace, setActiveWorkspace } from "@/lib/workspace-scope";

/** Shown only when the signed-in account belongs to more than one workspace. */
export function ChatWorkspaceSwitcher() {
  const t = useTranslations("Workspace");
  const [workspaces, setWorkspaces] = useState<Workspace.MembershipSummary[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    void client.auth.me().then((me) => {
      setWorkspaces(me.workspaces);
      const stored = activeWorkspace();
      const next = stored && me.workspaces.some((item) => item.id === stored) ? stored : me.workspaces[0]?.id;
      setCurrent(next ?? null);
      if (me.workspaces.length <= 1) setActiveWorkspace(undefined);
      else if (next && stored !== next) {
        // The agent list may already have loaded without a workspace. Reload once the choice is stored.
        setActiveWorkspace(next);
        window.location.reload();
      } else if (next) setActiveWorkspace(next);
    });
  }, []);

  if (workspaces.length <= 1) return null;
  return (
    <Select
      aria-label={t("switch")}
      data={workspaces.map((item) => ({ value: item.id, label: item.name }))}
      value={current}
      onChange={(value) => {
        if (!value) return;
        setActiveWorkspace(value);
        setCurrent(value);
        window.location.reload();
      }}
      w={160}
    />
  );
}
