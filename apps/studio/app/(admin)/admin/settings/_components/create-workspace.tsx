"use client";

import { Alert, Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { Workspace } from "@xone/contracts/workspace";
import { useTranslations } from "next-intl";
import { useState, type KeyboardEvent } from "react";

import { client } from "@/app/_lib/client";
import { useAction } from "@/app/_lib/use-request";
import { openWorkspace } from "@/app/_lib/workspace-scope";

/** Sits inside the settings form, so it submits through its own button. */
export function CreateWorkspace({ disabled }: { disabled: boolean }) {
  const t = useTranslations("Workspace");
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const action = useAction();
  const input = Workspace.CreateInput.safeParse({ name, slug });

  async function create() {
    if (!input.success || disabled || action.pending) return;
    const created = (
      await action.run(() => client.workspace.create(input.data))
    )?.value;
    if (!created) return;
    openWorkspace(created.id, "/admin/members");
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void create();
  }

  return (
    <Stack gap="sm">
      {action.error && (
        <Alert color="red" role="alert">
          {action.error}
        </Alert>
      )}
      <Text size="sm" c="dimmed">
        {t("slugHint")}
      </Text>
      <Group align="flex-end" onKeyDown={onKeyDown}>
        <TextInput
          label={t("name")}
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <TextInput
          label={t("slug")}
          placeholder="finance"
          maxLength={40}
          value={slug}
          onChange={(event) => setSlug(event.currentTarget.value)}
        />
        <Button
          type="button"
          disabled={disabled || !input.success}
          loading={action.pending}
          onClick={() => void create()}
        >
          {t("create")}
        </Button>
      </Group>
    </Stack>
  );
}
