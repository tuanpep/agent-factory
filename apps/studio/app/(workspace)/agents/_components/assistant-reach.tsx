"use client";

import { Badge, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";

/** The company assistant also passes work to directory agents, which its definition does not list. */
export function AssistantReach({ name }: { name: string }) {
  const t = useTranslations("Agents");
  const [reach, setReach] = useState<string[]>();
  useEffect(() => {
    let current = true;
    void (async () => {
      const settings = await client.settings.get();
      if (settings.defaultAgent !== name) return;
      const cards = await client.agent.directory();
      if (current)
        setReach(
          cards
            .filter((card) => card.usable && card.name !== name)
            .map((card) => card.name),
        );
    })().catch(() => undefined);
    return () => {
      current = false;
    };
  }, [name]);
  if (!reach) return null;
  return (
    <Stack gap={4} mb="xs">
      <Text size="sm">{t("assistantReach")}</Text>
      <Group gap="xs">
        {reach.map((agent) => (
          <Badge key={agent} variant="light" tt="none">
            {agent}
          </Badge>
        ))}
      </Group>
    </Stack>
  );
}
