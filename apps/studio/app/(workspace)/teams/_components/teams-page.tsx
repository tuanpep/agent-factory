"use client";

import { Button, Group, Select, Stack, Text, TextInput } from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { PageContainer } from "@/app/_components/page-container";
import { useAuth } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { activeWorkspace, memberships } from "@/app/_lib/workspace-scope";

const ROLES: Workspace.Role[] = ["viewer", "builder", "operator", "admin"];

export function TeamsPage() {
  const t = useTranslations("Teams");
  const { user } = useAuth();
  const workspaces = memberships(user);
  const workspaceID = activeWorkspace() ?? workspaces[0]?.id;
  const [teams, setTeams] = useState<Workspace.TeamDetail[]>([]);
  const [members, setMembers] = useState<Workspace.Member[]>([]);
  const [name, setName] = useState("");
  const [grant, setGrant] = useState<Workspace.Role>("viewer");
  const [addTo, setAddTo] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!workspaceID) return;
    void client.workspace.teams(workspaceID).then(setTeams, (cause: unknown) => setError(errorMessage(cause)));
    void client.workspace.members(workspaceID).then(setMembers, (cause: unknown) => setError(errorMessage(cause)));
  }, [workspaceID]);

  if (!workspaceID) return null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <Stack gap="md">
        {error && <Text c="red">{error}</Text>}
        {teams.length === 0 ? (
          <Text c="dimmed">{t("empty")}</Text>
        ) : (
          teams.map((team) => (
            <Stack key={team.id} gap="xs">
              <Group justify="space-between">
                <Text>
                  {team.name} · {team.members.length}
                </Text>
                <Select
                  aria-label={t("grant")}
                  data={ROLES}
                  value={team.grant}
                  onChange={(value) => {
                    if (!value) return;
                    void client.team.update(team.id, { grant: value as Workspace.Role }).then((saved) => {
                      setTeams((current) => current.map((item) => (item.id === saved.id ? saved : item)));
                    }, (cause: unknown) => setError(errorMessage(cause)));
                  }}
                />
              </Group>
              {team.members.map((member) => (
                <Group key={member.userID} justify="space-between">
                  <Text>
                    {member.name} · {member.role}
                  </Text>
                  <Button
                    variant="default"
                    onClick={() => {
                      void client.team
                        .update(team.id, {
                          members: team.members
                            .filter((item) => item.userID !== member.userID)
                            .map((item) => ({ userID: item.userID, role: item.role })),
                        })
                        .then((saved) => {
                          setTeams((current) => current.map((item) => (item.id === saved.id ? saved : item)));
                        }, (cause: unknown) => setError(errorMessage(cause)));
                    }}
                  >
                    {t("remove")}
                  </Button>
                </Group>
              ))}
              <Group align="flex-end">
                <Select
                  aria-label={t("add")}
                  data={members
                    .filter((member) => !team.members.some((item) => item.userID === member.userID))
                    .map((member) => ({ value: member.userID, label: member.name }))}
                  value={addTo[team.id] ?? null}
                  onChange={(value) => value && setAddTo((current) => ({ ...current, [team.id]: value }))}
                />
                <Button
                  onClick={() => {
                    const userID = addTo[team.id];
                    if (!userID) return;
                    void client.team
                      .update(team.id, {
                        members: [...team.members.map((item) => ({ userID: item.userID, role: item.role })), { userID, role: "member" }],
                      })
                      .then((saved) => {
                        setTeams((current) => current.map((item) => (item.id === saved.id ? saved : item)));
                      }, (cause: unknown) => setError(errorMessage(cause)));
                  }}
                >
                  {t("add")}
                </Button>
              </Group>
            </Stack>
          ))
        )}
        <Group align="flex-end">
          <TextInput label={t("name")} value={name} onChange={(event) => setName(event.currentTarget.value)} />
          <Select label={t("grant")} data={ROLES} value={grant} onChange={(value) => value && setGrant(value as Workspace.Role)} />
          <Button
            onClick={() => {
              void client.workspace.createTeam(workspaceID, { name, grant }).then(
                (created) => {
                  setTeams((current) => [...current, created]);
                  setName("");
                },
                (cause: unknown) => setError(errorMessage(cause)),
              );
            }}
          >
            {t("create")}
          </Button>
        </Group>
      </Stack>
    </PageContainer>
  );
}
