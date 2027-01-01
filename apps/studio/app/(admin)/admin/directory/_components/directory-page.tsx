"use client";

import {
  Alert,
  Button,
  Code,
  CopyButton,
  Group,
  Select,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { Scim } from "@xone/contracts/scim";
import type { Settings } from "@xone/contracts/settings";
import type { Workspace } from "@xone/contracts/workspace";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";

const ROLES = ["viewer", "builder", "operator", "admin"] as const;

export function DirectoryPage() {
  const t = useTranslations("Directory");
  const load = useCallback(
    async () => ({
      status: await client.directorySync.status(),
      settings: await client.settings.get(),
    }),
    [],
  );
  const resource = useResource("directory.sync", load);
  const action = useAction();
  const [token, setToken] = useState<string>();

  async function run(work: () => Promise<unknown>) {
    if (await action.run(work)) resource.reload();
  }

  const data = resource.data;
  const save = (scim: Settings.Info["scim"]) =>
    data && run(() => client.settings.update({ ...data.settings, scim }));
  const map = (groupID: string, mapping: Scim.Mapping["mapping"]) =>
    void run(() => client.directorySync.mapGroup(groupID, { mapping }));
  const address =
    typeof window === "undefined"
      ? Scim.BASE_PATH
      : `${window.location.origin}${Scim.BASE_PATH}`;

  return (
    <PageContainer>
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text>{t("description")}</Text>
        {action.error && (
          <Alert color="red" role="alert">
            {action.error}
          </Alert>
        )}
        {data === undefined ? (
          <LoadState
            error={
              resource.error === undefined
                ? undefined
                : errorMessage(resource.error)
            }
            onRetry={resource.reload}
          />
        ) : (
          <>
            <FormSection title={t("connection")}>
              <Stack gap="sm">
                <Text size="sm">
                  {t("address")} <Code>{address}</Code>
                </Text>
                <Text size="sm">
                  {data.status.credential
                    ? t("credential", {
                        from: data.status.credential.createdAt,
                        to: data.status.credential.lastUsedAt ?? t("never"),
                      })
                    : t("noCredential")}
                </Text>
                {token && (
                  <Alert title={t("tokenOnce")}>
                    <Group>
                      <Code>{token}</Code>
                      <CopyButton value={token}>
                        {({ copied, copy }) => (
                          <Button variant="default" onClick={copy}>
                            {copied ? t("copied") : t("copy")}
                          </Button>
                        )}
                      </CopyButton>
                    </Group>
                  </Alert>
                )}
                <Group>
                  <Button
                    loading={action.pending}
                    onClick={() =>
                      void run(async () =>
                        setToken(
                          (await client.directorySync.createCredential()).token,
                        ),
                      )
                    }
                  >
                    {data.status.credential ? t("replace") : t("create")}
                  </Button>
                  {data.status.credential && (
                    <Button
                      color="red"
                      variant="default"
                      onClick={() =>
                        void run(async () => {
                          await client.directorySync.revokeCredential();
                          setToken(undefined);
                        })
                      }
                    >
                      {t("revoke")}
                    </Button>
                  )}
                </Group>
              </Stack>
            </FormSection>
            <FormSection title={t("safety")}>
              <Stack gap="sm">
                <Switch
                  label={t("dryRun")}
                  description={t("dryRunHint")}
                  checked={data.settings.scim.dryRun}
                  onChange={(event) =>
                    void save({
                      ...data.settings.scim,
                      dryRun: event.currentTarget.checked,
                    })
                  }
                />
                <Switch
                  label={t("allowAdmin")}
                  description={t("allowAdminHint")}
                  checked={data.settings.scim.allowAdmin}
                  onChange={(event) =>
                    void save({
                      ...data.settings.scim,
                      allowAdmin: event.currentTarget.checked,
                    })
                  }
                />
                <Text size="sm">
                  {t("managed", { count: data.status.users })}
                </Text>
              </Stack>
            </FormSection>
            {data.status.planned.length > 0 && (
              <FormSection title={t("planned")} description={t("plannedHint")}>
                <Stack gap="xs">
                  {data.status.planned.map((entry) => (
                    <div key={entry.key}>
                      <Text size="sm">
                        {t(`actions.${entry.action}`)}: {entry.name}
                      </Text>
                      {entry.agents.map((agent) => (
                        <Text key={agent.agentID} size="sm" c="dimmed">
                          {agent.outcome === "moves"
                            ? t("moves", {
                                agent: agent.name,
                                to: agent.owner ?? "",
                              })
                            : t("pauses", { agent: agent.name })}
                        </Text>
                      ))}
                    </div>
                  ))}
                </Stack>
              </FormSection>
            )}
            <FormSection title={t("groups")} description={t("groupsHint")}>
              <Stack gap="sm">
                {data.status.groups.length === 0 && (
                  <Text c="dimmed">{t("noGroups")}</Text>
                )}
                {data.status.groups.map((group) => (
                  <Group key={group.id} align="flex-end">
                    <Text>
                      {group.displayName} ·{" "}
                      {t("members", { count: group.members })}
                    </Text>
                    <Select
                      aria-label={`${t("team")}: ${group.displayName}`}
                      placeholder={t("team")}
                      data={data.status.teams.map((team) => ({
                        value: team.id,
                        label: team.name,
                      }))}
                      value={group.teamID ?? null}
                      clearable
                      onChange={(teamID) =>
                        map(
                          group.id,
                          teamID
                            ? {
                                teamID: teamID as Workspace.Team["id"],
                                role: group.role ?? "viewer",
                              }
                            : null,
                        )
                      }
                    />
                    <Select
                      aria-label={`${t("role")}: ${group.displayName}`}
                      data={ROLES.filter(
                        (role) =>
                          role !== "admin" || data.settings.scim.allowAdmin,
                      ).map((role) => ({
                        value: role,
                        label: t(`roles.${role}`),
                      }))}
                      value={group.role ?? null}
                      disabled={!group.teamID}
                      allowDeselect={false}
                      onChange={(role) =>
                        role &&
                        group.teamID &&
                        map(group.id, {
                          teamID: group.teamID,
                          role: role as Workspace.Role,
                        })
                      }
                    />
                  </Group>
                ))}
              </Stack>
            </FormSection>
          </>
        )}
      </Stack>
    </PageContainer>
  );
}
