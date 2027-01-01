"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Workspace } from "@xone/contracts/workspace";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { WorkspaceUnavailable } from "@/app/_components/workspace-unavailable";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";
import { useWorkspaceRoles } from "@/app/_lib/use-workspace-roles";
import { currentMembership } from "@/app/_lib/workspace-scope";

export function TeamsPage() {
  const t = useTranslations("Teams");
  const roles = useWorkspaceRoles();
  const { user } = useAuth();
  const workspace = currentMembership(user);
  const workspaceID = workspace?.id;
  const [teams, setTeams] = useState<Workspace.TeamDetail[]>([]);
  const [members, setMembers] = useState<Workspace.Member[]>([]);
  const [name, setName] = useState("");
  const [grant, setGrant] = useState<Workspace.Role>("viewer");
  const [addTo, setAddTo] = useState<Record<string, string | null>>({});
  const [loadError, setLoadError] = useState<string>();
  const action = useAction();
  const error = action.error ?? loadError;

  useEffect(() => {
    if (!workspaceID) return;
    const failed = (cause: unknown) => setLoadError(errorMessage(cause));
    void client.workspace.teams(workspaceID).then(setTeams, failed);
    void client.workspace.members(workspaceID).then(setMembers, failed);
  }, [workspaceID]);

  if (!workspaceID) return <WorkspaceUnavailable title={t("title")} />;

  async function update(teamID: string, input: Workspace.TeamUpdateInput) {
    const saved = (await action.run(() => client.team.update(teamID, input)))
      ?.value;
    if (!saved) return false;
    setTeams((current) =>
      current.map((item) => (item.id === saved.id ? saved : item)),
    );
    return true;
  }

  async function add(team: Workspace.TeamDetail) {
    const userID = addTo[team.id];
    if (!userID) return;
    const members = [...roster(team), { userID, role: "member" as const }];
    if (await update(team.id, { members }))
      setAddTo((current) => ({ ...current, [team.id]: null }));
  }

  async function create(event: FormEvent, id: string) {
    event.preventDefault();
    const created = (
      await action.run(() => client.workspace.createTeam(id, { name, grant }))
    )?.value;
    if (!created) return;
    setTeams((current) => [...current, created]);
    setName("");
    setGrant("viewer");
  }

  return (
    <PageContainer>
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          meta={<Badge variant="light">{workspace.name}</Badge>}
        />
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {teams.length === 0 && <Text c="dimmed">{t("empty")}</Text>}
        {teams.map((team) => {
          const candidates = members
            .filter(
              (member) =>
                !team.members.some((item) => item.userID === member.userID),
            )
            .map((member) => ({ value: member.userID, label: member.name }));
          return (
            <FormSection
              key={team.id}
              title={team.name}
              description={t("count", { count: team.members.length })}
              actions={
                <Select
                  aria-label={`${t("grant")}: ${team.name}`}
                  data={roles.options}
                  value={team.grant}
                  allowDeselect={false}
                  onChange={(value) => {
                    if (!value) return;
                    void update(team.id, { grant: value as Workspace.Role });
                  }}
                />
              }
            >
              <Stack gap="sm">
                {team.members.map((member) => (
                  <Group key={member.userID} justify="space-between">
                    <Text>
                      {member.name} · {t(`roles.${member.role}`)}
                    </Text>
                    {member.directory ? (
                      <Badge variant="light">{t("fromDirectory")}</Badge>
                    ) : (
                      <Button
                        variant="default"
                        onClick={() =>
                          void update(team.id, {
                            members: roster(team).filter(
                              (item) => item.userID !== member.userID,
                            ),
                          })
                        }
                      >
                        {t("remove")}
                      </Button>
                    )}
                  </Group>
                ))}
                {candidates.length > 0 && (
                  <Group align="flex-end">
                    <Select
                      aria-label={`${t("pick")}: ${team.name}`}
                      placeholder={t("pick")}
                      data={candidates}
                      value={addTo[team.id] ?? null}
                      onChange={(value) =>
                        setAddTo((current) => ({
                          ...current,
                          [team.id]: value,
                        }))
                      }
                    />
                    <Button
                      variant="default"
                      disabled={!addTo[team.id]}
                      onClick={() => void add(team)}
                    >
                      {t("add")}
                    </Button>
                  </Group>
                )}
              </Stack>
            </FormSection>
          );
        })}
        <FormSection title={t("create")}>
          <form onSubmit={(event) => void create(event, workspaceID)}>
            <Group align="flex-end">
              <TextInput
                label={t("name")}
                required
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <Select
                label={t("grant")}
                data={roles.options}
                value={grant}
                allowDeselect={false}
                onChange={(value) => value && setGrant(value as Workspace.Role)}
              />
              <Button type="submit" loading={action.pending}>
                {t("create")}
              </Button>
            </Group>
          </form>
        </FormSection>
      </Stack>
    </PageContainer>
  );
}

function roster(team: Workspace.TeamDetail) {
  return team.members.map(({ userID, role }) => ({ userID, role }));
}
