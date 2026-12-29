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

export function MembersPage() {
  const t = useTranslations("Members");
  const { user } = useAuth();
  const workspaces = memberships(user);
  const workspaceID = activeWorkspace() ?? workspaces[0]?.id;
  const [members, setMembers] = useState<Workspace.Member[]>([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Workspace.Role>("viewer");
  const [link, setLink] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!workspaceID) return;
    void client.workspace.members(workspaceID).then(setMembers, (cause: unknown) => setError(errorMessage(cause)));
  }, [workspaceID]);

  if (!workspaceID) return null;

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <Stack gap="md">
        {error && <Text c="red">{error}</Text>}
        {members.length === 0 ? (
          <Text c="dimmed">{t("empty")}</Text>
        ) : (
          members.map((member) => (
            <Group key={member.userID} justify="space-between">
              <Text>
                {member.name} · {member.email}
              </Text>
              <Group gap="xs">
                <Select
                  aria-label={t("role")}
                  data={ROLES}
                  value={member.role}
                  onChange={(value) => {
                    if (!value) return;
                    setMembers((current) =>
                      current.map((item) =>
                        item.userID === member.userID ? { ...item, role: value as Workspace.Role } : item,
                      ),
                    );
                  }}
                />
                <Button
                  variant="default"
                  onClick={() =>
                    setMembers((current) => current.filter((item) => item.userID !== member.userID))
                  }
                >
                  {t("remove")}
                </Button>
              </Group>
            </Group>
          ))
        )}
        <Button
          onClick={() => {
            void client.workspace
              .setMembers(workspaceID, {
                members: members.map((member) => ({ userID: member.userID, role: member.role })),
              })
              .then(setMembers, (cause: unknown) => setError(errorMessage(cause)));
          }}
        >
          {t("save")}
        </Button>
        <Group align="flex-end">
          <TextInput label={t("email")} value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
          <TextInput label={t("name")} value={name} onChange={(event) => setName(event.currentTarget.value)} />
          <Select label={t("role")} data={ROLES} value={role} onChange={(value) => value && setRole(value as Workspace.Role)} />
          <Button
            onClick={() => {
              void client.workspace.invite(workspaceID, { email, name, role }).then(
                (result) => {
                  setLink(result.link);
                  setMembers((current) => [...current.filter((item) => item.userID !== result.membership.userID), result.membership]);
                },
                (cause: unknown) => setError(errorMessage(cause)),
              );
            }}
          >
            {t("invite")}
          </Button>
        </Group>
        {link && (
          <Text>
            {t("link")}: {link}
          </Text>
        )}
      </Stack>
    </PageContainer>
  );
}
