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
import type { Promotion } from "@xone/contracts/promotion";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";

/** The person's own agents, and the way to make one. Shows nothing to people with neither. */
export function MyAgents() {
  const t = useTranslations("Maker");
  const [mine, setMine] = useState<PersonalAgent.Summary[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const share = useTranslations("Share");
  /** The newest sharing request of each agent. */
  const [sharing, setSharing] = useState(new Map<string, Promotion.State>());

  useEffect(() => {
    let current = true;
    client.agent
      .personalRights()
      .then((rights) => current && setCanCreate(rights.create))
      .catch(() => undefined);
    client.personalAgent
      .list()
      .then(async (found) => {
        if (!current) return;
        setMine(found);
        if (!found.length) return;
        // Newest first, so the first of each agent wins.
        const requests = await client.promotion.list();
        if (current)
          setSharing(
            new Map(
              requests
                .toReversed()
                .map((entry) => [entry.agentID, entry.state]),
            ),
          );
      })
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
              <Group gap="xs">
                {sharing.has(agent.id) ? (
                  <Badge variant="outline">
                    {t("sharing", {
                      state: share(`states.${sharing.get(agent.id)!}`),
                    })}
                  </Badge>
                ) : null}
                <Badge variant="light">{t("personal")}</Badge>
              </Group>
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
