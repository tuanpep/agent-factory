"use client";

import {
  Box,
  Button,
  NavLink,
  Popover,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconCheck, IconSearch, IconSelector } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type KeyboardEvent } from "react";
import type { Agent } from "@xone/contracts/agent";

import { AgentAvatar } from "./agent-avatar";
import classes from "./workspace.module.css";

/** Chooses the agent for a new chat, with searchable pinned, recent and remaining groups. */
export function AgentPicker({
  agents,
  selected,
  onChange,
  locked,
  pinnedAgentIDs = [],
  recentAgentIDs = [],
}: {
  agents: Agent.Summary[];
  selected: string;
  onChange: (id: string) => void;
  locked: boolean;
  pinnedAgentIDs?: string[];
  recentAgentIDs?: string[];
}) {
  const t = useTranslations("Agent");
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const current = agents.find((agent) => agent.id === selected);
  const label = current ? t("agentChoice", { name: current.name }) : t("agent");
  const term = query.trim().toLowerCase();
  const matches = (agent: Agent.Summary) =>
    !term ||
    agent.name.toLowerCase().includes(term) ||
    agent.description.toLowerCase().includes(term);
  const byID = new Map(agents.map((agent) => [agent.id, agent]));
  const pinnedSet = new Set(pinnedAgentIDs);
  const pinned = pinnedAgentIDs.flatMap((id) => {
    const agent = byID.get(id);
    return agent && matches(agent) ? [agent] : [];
  });
  const recent = recentAgentIDs
    .filter((id) => !pinnedSet.has(id))
    .flatMap((id) => {
      const agent = byID.get(id);
      return agent && matches(agent) ? [agent] : [];
    })
    .slice(0, 4);
  const recentSet = new Set(recent.map((agent) => agent.id));
  const rest = agents.filter(
    (agent) =>
      !pinnedSet.has(agent.id) && !recentSet.has(agent.id) && matches(agent),
  );
  const groups = [
    { key: "pinned", label: t("pinnedAgents"), items: pinned },
    { key: "recent", label: t("recentAgents"), items: recent },
    { key: "all", label: t("allAgents"), items: rest },
  ].filter((group) => group.items.length > 0);
  const showGroupLabels = groups.length > 1 || groups[0]?.key !== "all";

  function setOpen(next: boolean) {
    setOpened(next);
    if (!next) setQuery("");
  }

  function choose(id: string) {
    onChange(id);
    setOpen(false);
  }

  function options() {
    return Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>(
        "[data-agent-option]",
      ) ?? [],
    );
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && groups.length > 0) {
      event.preventDefault();
      options()[0]?.focus();
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      const first = groups[0]?.items[0];
      if (first) {
        event.preventDefault();
        choose(first.id);
      }
    }
  }

  function onOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = options();
    const next =
      items[
        items.indexOf(event.currentTarget) +
          (event.key === "ArrowDown" ? 1 : -1)
      ];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  }

  return (
    <Popover
      opened={opened}
      onChange={setOpen}
      position="bottom-start"
      width="min(21.25rem, calc(100vw - 2rem))"
      shadow="md"
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          type="button"
          variant="subtle"
          color="gray"
          size="sm"
          w={240}
          maw="100%"
          mb={4}
          px="xs"
          justify="space-between"
          className={classes["agent-picker"]}
          disabled={locked}
          aria-label={label}
          leftSection={current && <AgentAvatar name={current.name} size={28} />}
          rightSection={<IconSelector size={14} aria-hidden />}
          styles={{
            label: {
              flex: 1,
              textAlign: "left",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            },
          }}
          onClick={() => setOpen(!opened)}
        >
          {current?.name ?? t("agent")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap="xs">
          <TextInput
            type="search"
            size="sm"
            data-autofocus
            aria-label={t("searchAgents")}
            placeholder={t("searchAgents")}
            leftSection={<IconSearch size={14} aria-hidden />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onSearchKeyDown}
          />
          {groups.length === 0 ? (
            <Text size="sm" c="dimmed" px="xs" py={4} role="status">
              {t("noAgentsFound")}
            </Text>
          ) : (
            <ScrollArea.Autosize
              mah={320}
              w="100%"
              type="auto"
              scrollbars="y"
              styles={{ content: { minWidth: 0 } }}
            >
              <Box ref={list} miw={0}>
                {groups.map((group) => (
                  <Box
                    key={group.key}
                    component="section"
                    aria-label={group.label}
                    miw={0}
                  >
                    {showGroupLabels && (
                      <Text size="xs" fw={600} c="dimmed" px="xs" py={4}>
                        {group.label}
                      </Text>
                    )}
                    <Stack gap={2} miw={0}>
                      {group.items.map((agent) => (
                        <NavLink
                          key={agent.id}
                          component="button"
                          type="button"
                          data-agent-option
                          className={classes["nav-item"]}
                          w="100%"
                          miw={0}
                          aria-label={agent.name}
                          aria-description={agent.description || undefined}
                          aria-pressed={agent.id === selected}
                          active={agent.id === selected}
                          leftSection={
                            <AgentAvatar name={agent.name} size={32} />
                          }
                          rightSection={
                            agent.id === selected ? (
                              <IconCheck size={16} aria-hidden />
                            ) : undefined
                          }
                          label={agent.name}
                          description={agent.description || undefined}
                          noWrap
                          styles={{
                            body: { minWidth: 0 },
                            description: {
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            },
                          }}
                          onClick={() => choose(agent.id)}
                          onKeyDown={onOptionKeyDown}
                        />
                      ))}
                    </Stack>
                  </Box>
                ))}
              </Box>
            </ScrollArea.Autosize>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
