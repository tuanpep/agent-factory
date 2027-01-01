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
import { Workspace } from "@xone/contracts/workspace";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { CopyButton } from "@/app/_components/copy-button";
import { FormSection } from "@/app/_components/form-section";
import { PageContainer } from "@/app/_components/page-container";
import { WorkspaceUnavailable } from "@/app/_components/workspace-unavailable";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";
import { useWorkspaceRoles } from "@/app/_lib/use-workspace-roles";
import { currentMembership } from "@/app/_lib/workspace-scope";

export function MembersPage() {
  const t = useTranslations("Members");
  const roles = useWorkspaceRoles();
  const { user } = useAuth();
  const workspace = currentMembership(user);
  const workspaceID = workspace?.id;
  const [members, setMembers] = useState<Workspace.Member[]>([]);
  const [dirty, setDirty] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Workspace.Role>("viewer");
  const [link, setLink] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const action = useAction();
  const error = action.error ?? loadError;

  useEffect(() => {
    if (!workspaceID) return;
    void client.workspace
      .members(workspaceID)
      .then(setMembers, (cause: unknown) => setLoadError(errorMessage(cause)));
  }, [workspaceID]);

  if (!workspaceID) return <WorkspaceUnavailable title={t("title")} />;

  function edit(next: Workspace.Member[]) {
    setMembers(next);
    setDirty(true);
  }

  async function save(id: string) {
    // Only direct roles are saved, or a role granted by a team would become permanent.
    const direct = members.flatMap((member) =>
      member.directRole
        ? [{ userID: member.userID, role: member.directRole }]
        : [],
    );
    const saved = (
      await action.run(() =>
        client.workspace.setMembers(id, { members: direct }),
      )
    )?.value;
    if (!saved) return;
    setMembers(saved);
    setDirty(false);
  }

  async function invite(event: FormEvent, id: string) {
    event.preventDefault();
    const result = (
      await action.run(() => client.workspace.invite(id, { email, name, role }))
    )?.value;
    if (!result) return;
    setLink(result.link);
    setMembers((current) => [
      ...current.filter((item) => item.userID !== result.membership.userID),
      result.membership,
    ]);
    setEmail("");
    setName("");
    setRole("viewer");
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
        <Stack gap="md" className="studio-surface">
          {members.length === 0 && <Text c="dimmed">{t("empty")}</Text>}
          {members.map((member) => (
            <Group key={member.userID} justify="space-between">
              <Group gap="xs">
                <Text>
                  {member.name} · {member.email}
                </Text>
                {member.role !== member.directRole &&
                  (!member.directRole ||
                    Workspace.ROLE_RANK[member.role] >
                      Workspace.ROLE_RANK[member.directRole]) && (
                    <Badge variant="light" color="gray">
                      {t("viaTeam", { label: roles.label(member.role) })}
                    </Badge>
                  )}
              </Group>
              <Group gap="xs">
                <Select
                  aria-label={`${t("role")}: ${member.name}`}
                  data={roles.options}
                  value={member.directRole ?? null}
                  placeholder={roles.label(member.role)}
                  allowDeselect={false}
                  onChange={(value) => {
                    if (!value) return;
                    edit(
                      members.map((item) =>
                        item.userID === member.userID
                          ? { ...item, directRole: value as Workspace.Role }
                          : item,
                      ),
                    );
                  }}
                />
                {member.directRole && (
                  <Button
                    variant="default"
                    onClick={() =>
                      edit(
                        members.filter((item) => item.userID !== member.userID),
                      )
                    }
                  >
                    {t("remove")}
                  </Button>
                )}
              </Group>
            </Group>
          ))}
          <Group>
            <Button
              loading={action.pending}
              disabled={!dirty}
              onClick={() => void save(workspaceID)}
            >
              {t("save")}
            </Button>
          </Group>
        </Stack>
        <FormSection title={t("inviteTitle")}>
          <form onSubmit={(event) => void invite(event, workspaceID)}>
            <Stack gap="md">
              <Group align="flex-end">
                <TextInput
                  label={t("email")}
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                />
                <TextInput
                  label={t("name")}
                  required
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
                <Select
                  label={t("role")}
                  data={roles.options}
                  value={role}
                  allowDeselect={false}
                  onChange={(value) =>
                    value && setRole(value as Workspace.Role)
                  }
                />
                <Button type="submit" loading={action.pending}>
                  {t("invite")}
                </Button>
              </Group>
              {link && (
                <Group align="flex-end" wrap="nowrap">
                  <TextInput label={t("link")} value={link} readOnly flex={1} />
                  <CopyButton text={link} label={t("copyLink")} />
                </Group>
              )}
            </Stack>
          </form>
        </FormSection>
      </Stack>
    </PageContainer>
  );
}
