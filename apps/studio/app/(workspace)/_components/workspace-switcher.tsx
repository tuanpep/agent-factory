"use client";

import { Button, Group, Select, TextInput } from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";
import {
  activeWorkspace,
  setActiveWorkspace,
} from "@/app/_lib/workspace-scope";

export function WorkspaceSwitcher({
  workspaces,
  installAdmin,
}: {
  workspaces: readonly Workspace.MembershipSummary[];
  installAdmin: boolean;
}) {
  const t = useTranslations("Workspace");
  const [picked, setPicked] = useState<string | undefined>(() => activeWorkspace());
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const current =
    picked && workspaces.some((item) => item.id === picked) ? picked : workspaces[0]?.id;

  useEffect(() => {
    if (workspaces.length <= 1) {
      setActiveWorkspace(undefined);
      return;
    }
    if (!current || activeWorkspace() === current) return;
    // A multi-workspace account must name a workspace before catalog lists load unscoped.
    setActiveWorkspace(current);
    window.location.reload();
  }, [workspaces, current]);

  if (workspaces.length <= 1 && !installAdmin) return null;

  return (
    <Group gap="xs" wrap="nowrap">
      {workspaces.length > 1 && (
        <Select
          aria-label={t("switch")}
          data={workspaces.map((item) => ({ value: item.id, label: item.name }))}
          value={current ?? null}
          onChange={(value) => {
            if (!value) return;
            setActiveWorkspace(value);
            setPicked(value);
            window.location.reload();
          }}
          w={180}
        />
      )}
      {installAdmin && (
        <>
          <Button variant="default" size="xs" onClick={() => setCreating((open) => !open)}>
            {t("create")}
          </Button>
          {creating && (
            <Group gap="xs">
              <TextInput
                aria-label={t("name")}
                placeholder={t("name")}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <TextInput
                aria-label={t("slug")}
                placeholder={t("slug")}
                value={slug}
                onChange={(event) => setSlug(event.currentTarget.value)}
              />
              <Button
                size="xs"
                onClick={() => {
                  void client.workspace.create({ name, slug }).then((created) => {
                    setActiveWorkspace(created.id);
                    window.location.reload();
                  });
                }}
              >
                {t("create")}
              </Button>
            </Group>
          )}
        </>
      )}
    </Group>
  );
}
