"use client";

import {
  Button,
  Group,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { PageContainer } from "@/app/_components/page-container";
import { useAuth } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { currentMembership } from "@/app/_lib/workspace-scope";
import { WorkspaceUnavailable } from "@/app/_components/workspace-unavailable";

export function WorkspaceSecretsPage() {
  const t = useTranslations("WorkspaceSecrets");
  const { user } = useAuth();
  const workspaceID = currentMembership(user)?.id;
  const [secrets, setSecrets] = useState<Workspace.SecretMetadata[]>([]);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();

  const reload = () => {
    if (!workspaceID) return;
    void client.workspace
      .secrets(workspaceID)
      .then(setSecrets, (cause: unknown) => setError(errorMessage(cause)));
  };

  useEffect(() => {
    if (!workspaceID) return;
    void client.workspace
      .secrets(workspaceID)
      .then(setSecrets, (cause: unknown) => setError(errorMessage(cause)));
  }, [workspaceID]);

  if (!workspaceID) return <WorkspaceUnavailable title={t("title")} />;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <Stack gap="md">
        {error && <Text c="red">{error}</Text>}
        {secrets.length === 0 ? (
          <Text c="dimmed">{t("empty")}</Text>
        ) : (
          secrets.map((secret) => (
            <Group key={secret.name} justify="space-between">
              <Text>{secret.name}</Text>
              <Button
                variant="default"
                onClick={() => {
                  void client.workspace
                    .removeSecret(workspaceID, secret.name)
                    .then(reload, (cause: unknown) =>
                      setError(errorMessage(cause)),
                    );
                }}
              >
                {t("remove")}
              </Button>
            </Group>
          ))
        )}
        <Group align="flex-end">
          <TextInput
            label={t("name")}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <PasswordInput
            label={t("value")}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <Button
            onClick={() => {
              void client.workspace
                .putSecret(workspaceID, name, { value })
                .then(
                  () => {
                    setName("");
                    setValue("");
                    reload();
                  },
                  (cause: unknown) => setError(errorMessage(cause)),
                );
            }}
          >
            {t("save")}
          </Button>
        </Group>
      </Stack>
    </PageContainer>
  );
}
