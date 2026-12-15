"use client";

import { Group, Select, Stack, Text, Tooltip } from "@mantine/core";
import { IconSelector } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";

import { AgentAvatar } from "./agent-avatar";

/** Chooses the agent for a new chat; each option shows avatar, name and description. */
export function AgentPicker({
  agents,
  selected,
  onChange,
  locked,
}: {
  agents: Agent.Summary[];
  selected: string;
  onChange: (id: string) => void;
  locked: boolean;
}) {
  const t = useTranslations("Agent");
  const current = agents.find((agent) => agent.id === selected);

  return (
    <Select
      aria-label={t("agent")}
      variant="unstyled"
      size="sm"
      w={240}
      maw="100%"
      mb={4}
      allowDeselect={false}
      data={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
      value={selected}
      disabled={locked}
      onChange={(value) => value && onChange(value)}
      leftSection={current && <AgentAvatar name={current.name} size={22} />}
      rightSection={<IconSelector size={14} aria-hidden />}
      comboboxProps={{ position: "bottom-start", width: 340 }}
      renderOption={({ option }) => {
        const agent = agents.find((item) => item.id === option.value);
        return (
          <Tooltip
            label={agent?.description}
            disabled={!agent?.description}
            multiline
            w={260}
            position="right"
            openDelay={300}
          >
            <Group gap="sm" wrap="nowrap" w="100%">
              <AgentAvatar name={option.label} size={32} />
              <Stack gap={0} miw={0} flex={1}>
                <Text size="sm" fw={600} truncate>
                  {option.label}
                </Text>
                {agent?.description && (
                  <Text size="xs" c="dimmed" truncate>
                    {agent.description}
                  </Text>
                )}
              </Stack>
            </Group>
          </Tooltip>
        );
      }}
    />
  );
}
