"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { Project } from "@xone/contracts/project";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useCallback, useEffect, useState } from "react";

import { client } from "@/modules/auth/client";

export function ProjectsPage() {
  const projectID = useSearchParams().get("project");
  return (
    <Stack p="lg" gap="md" maw={960} mx="auto">
      {projectID ? (
        <ProjectView key={projectID} projectID={projectID} />
      ) : (
        <ProjectList />
      )}
    </Stack>
  );
}

const projectHref = (id: string) =>
  `/projects?${new URLSearchParams({ project: id })}`;

function ProjectList() {
  const t = useTranslations("Projects");
  const router = useRouter();
  const [projects, setProjects] = useState<Project.Info[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    client.project
      .list()
      .then(setProjects)
      .catch(() => setError(t("failed")));
  }, [t]);

  function create(event: FormEvent) {
    event.preventDefault();
    client.project
      .create({ name })
      .then((project) => router.push(projectHref(project.id)))
      .catch((cause: Error) => setError(cause.message));
  }

  return (
    <>
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href="/">{t("back")}</Anchor>
      </Group>
      <Text c="dimmed">{t("intro")}</Text>
      {error ? <Alert color="red">{error}</Alert> : null}
      <form onSubmit={create}>
        <Group align="end">
          <TextInput
            label={t("name")}
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <Button type="submit" disabled={!name.trim()}>
            {t("create")}
          </Button>
        </Group>
      </form>
      {!projects && !error ? <Loader aria-label={t("loading")} /> : null}
      {projects?.length === 0 ? <Text>{t("empty")}</Text> : null}
      {projects?.map((project) => (
        <Card key={project.id} withBorder>
          <Group justify="space-between">
            <Anchor href={projectHref(project.id)}>{project.name}</Anchor>
            {project.closedAt ? <Badge>{t("closed")}</Badge> : null}
          </Group>
        </Card>
      ))}
    </>
  );
}

interface Loaded {
  project: Project.Detail;
  conversations: Project.Conversation[];
  files: Project.File[];
  agents: { value: string; label: string }[];
  userID: string;
}

function ProjectView({ projectID }: { projectID: string }) {
  const t = useTranslations("Projects");
  const router = useRouter();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [agentID, setAgentID] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        client.project.get(projectID),
        client.project.conversations(projectID),
        client.project.files(projectID),
        client.agent.list(),
        client.auth.me(),
      ]).then(([project, conversations, files, agents, me]) =>
        setData({
          project,
          conversations,
          files,
          agents: agents.map((agent) => ({
            value: agent.id,
            label: agent.name,
          })),
          userID: me.id,
        }),
      ),
    [projectID],
  );

  useEffect(() => {
    load().catch((cause: Error) => setError(cause.message));
  }, [load]);

  const act = (work: Promise<unknown>) => {
    setError("");
    work.then(load).catch((cause: Error) => setError(cause.message));
  };

  if (!data)
    return error ? (
      <Alert color="red">{error}</Alert>
    ) : (
      <Loader aria-label={t("loading")} />
    );

  const { project, conversations, files, agents, userID } = data;
  const owner = project.role === "owner";
  const open = project.closedAt === null;

  return (
    <>
      <Group justify="space-between">
        <Group>
          <Title order={1}>{project.name}</Title>
          {open ? null : <Badge>{t("closed")}</Badge>}
        </Group>
        <Anchor href="/projects">{t("all")}</Anchor>
      </Group>
      {error ? <Alert color="red">{error}</Alert> : null}

      <Title order={2}>{t("conversations")}</Title>
      <Text c="dimmed">{t("visibility")}</Text>
      {open && project.role ? (
        <Group align="end">
          <Select
            label={t("agent")}
            data={agents}
            value={agentID}
            onChange={setAgentID}
            searchable
          />
          <Button
            disabled={!agentID}
            onClick={() =>
              client.project
                .startConversation(projectID, { agentID: agentID! })
                .then((session) =>
                  window.location.assign(
                    `/?${new URLSearchParams({ chat: session.id })}`,
                  ),
                )
                .catch((cause: Error) => setError(cause.message))
            }
          >
            {t("start")}
          </Button>
        </Group>
      ) : null}
      {conversations.length === 0 ? <Text>{t("noConversations")}</Text> : null}
      {conversations.map((conversation) => (
        <Group key={conversation.id} justify="space-between">
          <Anchor href={`/?${new URLSearchParams({ chat: conversation.id })}`}>
            {conversation.title}
          </Anchor>
          <Text size="sm" c="dimmed">
            {t("startedBy", { name: conversation.startedBy })}
          </Text>
        </Group>
      ))}

      {files.length ? (
        <>
          <Title order={2}>{t("files")}</Title>
          {files.map((file) => (
            <Anchor
              key={`${file.sessionID}/${file.id}`}
              href={`/?${new URLSearchParams({ chat: file.sessionID })}`}
            >
              {file.filename}
            </Anchor>
          ))}
        </>
      ) : null}

      <Title order={2}>{t("members")}</Title>
      {project.members.map((member) => (
        <Group key={member.userID} justify="space-between">
          <Text>
            {member.name} ({member.email})
          </Text>
          <Group>
            {member.role === "owner" ? <Badge>{t("owner")}</Badge> : null}
            {owner && member.userID !== userID ? (
              <Button
                variant="subtle"
                color="red"
                onClick={() =>
                  act(client.project.removeMember(projectID, member.userID))
                }
              >
                {t("remove")}
              </Button>
            ) : null}
          </Group>
        </Group>
      ))}
      {owner && open ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            act(
              client.project
                .addMember(projectID, { email })
                .then(() => setEmail("")),
            );
          }}
        >
          <Group align="end">
            <TextInput
              type="email"
              label={t("email")}
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
            />
            <Button type="submit" disabled={!email.trim()}>
              {t("add")}
            </Button>
          </Group>
        </form>
      ) : null}

      <Group>
        {project.role ? (
          <Button
            variant="default"
            onClick={() =>
              client.project
                .removeMember(projectID, userID)
                .then(() => router.push("/projects"))
                .catch((cause: Error) => setError(cause.message))
            }
          >
            {t("leave")}
          </Button>
        ) : null}
        {owner && open ? (
          <Button
            color="red"
            variant={closing ? "filled" : "subtle"}
            onClick={() =>
              closing ? act(client.project.close(projectID)) : setClosing(true)
            }
          >
            {closing ? t("confirmClose") : t("close")}
          </Button>
        ) : null}
      </Group>
    </>
  );
}
