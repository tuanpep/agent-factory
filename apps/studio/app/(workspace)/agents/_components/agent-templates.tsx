"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { AgentTemplate } from "@xone/contracts/agent-template";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AuthorOnly } from "@/app/_components/auth/admin-only";
import { useAuth } from "@/app/_components/auth/auth-context";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useResource } from "@/app/_lib/use-request";
import { AgentCreateRecordFields } from "./agent-record-panel";

const loadTemplates = () => client.agentTemplate.list();

/** Names a new agent and drafts it from the chosen template. */
function StartForm({ template }: { template: AgentTemplate.Info }) {
  const t = useTranslations("Agents.templates");
  const router = useRouter();
  const [name, setName] = useState(template.name);
  const [ownerID, setOwnerID] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function start() {
    setPending(true);
    setError(undefined);
    try {
      const agent = await client.agentTemplate.draft(template.id, {
        name: name.trim(),
        ...(ownerID ? { ownerID: ownerID as never } : {}),
        ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
      });
      invalidate("agent");
      router.push(`/agents/${agent.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
      setPending(false);
    }
  }

  return (
    <Stack gap="sm">
      <TextInput
        label={t("agentName")}
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        required
      />
      <AgentCreateRecordFields
        ownerID={ownerID}
        purpose={purpose}
        onOwner={setOwnerID}
        onPurpose={setPurpose}
      />
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      <Button
        type="button"
        w="fit-content"
        loading={pending}
        disabled={!name.trim()}
        onClick={() => void start()}
      >
        {t("create")}
      </Button>
    </Stack>
  );
}

function Templates() {
  const t = useTranslations("Agents.templates");
  const { user } = useAuth();
  const templates = useResource("agentTemplate.list", loadTemplates);
  const [chosen, setChosen] = useState<AgentTemplate.Info>();
  const [error, setError] = useState<string>();

  if (!templates.data)
    return (
      <LoadState
        error={templates.error ? errorMessage(templates.error) : undefined}
        onRetry={templates.reload}
      />
    );

  async function remove(id: string) {
    setError(undefined);
    try {
      await client.agentTemplate.remove(id);
      templates.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const departments = [
    ...new Set(templates.data.map((entry) => entry.department)),
  ];
  return (
    <Stack gap="lg">
      <Title order={1} size="h2">
        {t("title")}
      </Title>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {departments.length === 0 && <Text c="dimmed">{t("empty")}</Text>}
      {departments.map((department) => (
        <Stack key={department} gap="sm">
          <Title order={2} size="h4">
            {department}
          </Title>
          {templates.data
            ?.filter((entry) => entry.department === department)
            .map((entry) => (
              <Card key={entry.id} withBorder padding="sm" radius="sm">
                <Group justify="space-between" align="flex-start">
                  <Stack gap={4}>
                    <Text fw={600}>{entry.name}</Text>
                    {entry.description && (
                      <Text size="sm" c="dimmed">
                        {entry.description}
                      </Text>
                    )}
                    {!entry.usable && <Text size="sm">{t("noAccess")}</Text>}
                  </Stack>
                  <Group gap="xs">
                    <Button
                      type="button"
                      size="xs"
                      disabled={!entry.usable}
                      onClick={() => setChosen(entry)}
                    >
                      {t("use")}
                    </Button>
                    {isAdmin(user) && (
                      <Button
                        type="button"
                        size="xs"
                        variant="subtle"
                        color="red"
                        onClick={() => void remove(entry.id)}
                      >
                        {t("remove")}
                      </Button>
                    )}
                  </Group>
                </Group>
              </Card>
            ))}
        </Stack>
      ))}
      <Modal
        opened={chosen !== undefined}
        onClose={() => setChosen(undefined)}
        title={chosen?.name}
      >
        {chosen && <StartForm key={chosen.id} template={chosen} />}
      </Modal>
    </Stack>
  );
}

/** Approved examples to start a new agent from, by department. */
export function AgentTemplatesPage() {
  return (
    <AuthorOnly>
      <PageContainer>
        <Templates />
      </PageContainer>
    </AuthorOnly>
  );
}

/** Admins save this agent's draft as a department template. */
export function SaveAsTemplate({
  agentID,
  name,
}: {
  agentID: string;
  name: string;
}) {
  const t = useTranslations("Agents.templates");
  const [opened, setOpened] = useState(false);
  const [department, setDepartment] = useState("");
  const [title, setTitle] = useState(name);
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);

  async function save() {
    setPending(true);
    setError(undefined);
    try {
      await client.agentTemplate.create({
        agentID: agentID as never,
        department: department.trim(),
        name: title.trim(),
        description: description.trim(),
      });
      invalidate("agentTemplate");
      setSaved(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="xs"
        variant="default"
        w="fit-content"
        onClick={() => {
          setSaved(false);
          setOpened(true);
        }}
      >
        {t("save")}
      </Button>
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("save")}>
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t("saveNotice")}
          </Text>
          <TextInput
            label={t("department")}
            value={department}
            maxLength={60}
            onChange={(event) => setDepartment(event.currentTarget.value)}
            required
          />
          <TextInput
            label={t("name")}
            value={title}
            maxLength={120}
            onChange={(event) => setTitle(event.currentTarget.value)}
            required
          />
          <TextInput
            label={t("descriptionLabel")}
            value={description}
            maxLength={500}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {saved && <Alert color="green">{t("saved")}</Alert>}
          <Button
            type="button"
            w="fit-content"
            loading={pending}
            disabled={saved || !department.trim() || !title.trim()}
            onClick={() => void save()}
          >
            {t("saveConfirm")}
          </Button>
        </Stack>
      </Modal>
    </>
  );
}
