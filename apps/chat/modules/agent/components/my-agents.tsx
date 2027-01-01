"use client";

import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { PersonalAgent } from "@xone/contracts/personal-agent";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";

/** The person's own agents, and the way to make one. Shows nothing to people with neither. */
export function MyAgents() {
  const t = useTranslations("Maker");
  const [mine, setMine] = useState<PersonalAgent.Summary[]>([]);
  const [canCreate, setCanCreate] = useState(false);

  useEffect(() => {
    let current = true;
    client.agent
      .personalRights()
      .then((rights) => current && setCanCreate(rights.create))
      .catch(() => undefined);
    client.personalAgent
      .list()
      .then((found) => current && setMine(found))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  if (!canCreate && !mine.length) return null;
  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Title order={2}>{t("mine")}</Title>
        {canCreate ? (
          <Button component="a" href="/agents/new">
            {t("title")}
          </Button>
        ) : null}
      </Group>
      {mine.map((agent) => (
        <Card key={agent.id} withBorder padding="md">
          <Stack gap="xs">
            <Group justify="space-between">
              <Text fw={600}>{agent.name}</Text>
              <Badge variant="light">{t("personal")}</Badge>
            </Group>
            {agent.description ? (
              <Text size="sm">{agent.description}</Text>
            ) : null}
            <Group>
              <Anchor href={`/?agent=${encodeURIComponent(agent.id)}`}>
                {t("chat")}
              </Anchor>
              <Anchor href={`/agents/${encodeURIComponent(agent.id)}`}>
                {t("edit")}
              </Anchor>
            </Group>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}
