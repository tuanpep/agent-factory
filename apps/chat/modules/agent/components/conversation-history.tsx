"use client";

import {
  Box,
  Menu,
  NavLink,
  Stack,
  Text,
  TextInput,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import {
  IconCheck,
  IconHistory,
  IconPlus,
  IconMessage,
  IconSelector,
  IconSettings,
  IconShieldCheck,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";
import type { Session } from "@xone/contracts/session";
import { useState, type MouseEvent } from "react";

import { AgentAvatar } from "./agent-avatar";
import { conversationHref, historyHref } from "../lib/chat-location";
import classes from "./workspace.module.css";

export function ConversationHistory({
  agents,
  selectedAgentID,
  agentSelectionLocked,
  onChooseAgent,
  sessions,
  sessionID,
  history,
  approvalSessions,
  onNavigate,
  onSettings,
  onPermissions,
}: {
  agents: Agent.Summary[];
  selectedAgentID?: string;
  agentSelectionLocked: boolean;
  onChooseAgent: (id: string) => void;
  sessions: Session.Info[];
  sessionID: string | null;
  history: boolean;
  approvalSessions: ReadonlySet<string>;
  onNavigate: (href: string) => void;
  onSettings: () => void;
  onPermissions: () => void;
}) {
  const t = useTranslations("Agent");
  const shell = useTranslations("Shell");
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matching = term
    ? sessions.filter(
        ({ title, agent }) =>
          title.toLowerCase().includes(term) ||
          agent.toLowerCase().includes(term),
      )
    : sessions;

  function navigate(event: MouseEvent<HTMLElement>, href: string) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.button !== 0
    )
      return;
    event.preventDefault();
    onNavigate(href);
  }

  const startingChat = !history && sessionID === null;
  return (
    <Stack
      className={classes.history}
      component="nav"
      aria-label={t("historyLabel")}
      gap={0}
    >
      <Box className={classes["nav-group"]}>
        <NavLink
          component="a"
          className={classes["nav-item"]}
          href="/"
          active={startingChat}
          aria-current={startingChat ? "page" : undefined}
          label={t("newChat")}
          leftSection={<IconPlus size={18} aria-hidden />}
          onClick={(event) => navigate(event, "/")}
        />
        {(sessions.length > 0 || query) && (
          <TextInput
            type="search"
            size="sm"
            mt="xs"
            aria-label={t("searchConversations")}
            placeholder={t("searchConversations")}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        )}
        {term && matching.length === 0 && (
          <Text size="sm" c="dimmed" mt="xs" px="xs" role="status">
            {t("noMatchingConversations")}
          </Text>
        )}
      </Box>
      <Box className={classes["history-list"]}>
        {agents.length > 0 && (
          <Box component="section" aria-label={t("catalog")} mb="md">
            <NavLabel>{t("catalog")}</NavLabel>
            {agents.map((agent) => (
              <Tooltip
                key={agent.id}
                label={agent.description}
                disabled={!agent.description}
                multiline
                w={240}
                position="right"
                openDelay={300}
              >
                <NavLink
                  component="button"
                  type="button"
                  className={classes["nav-item"]}
                  aria-label={agent.name}
                  aria-description={agent.description || undefined}
                  aria-pressed={selectedAgentID === agent.id}
                  disabled={agentSelectionLocked}
                  aria-disabled={agentSelectionLocked || undefined}
                  tabIndex={agentSelectionLocked ? -1 : undefined}
                  leftSection={<AgentAvatar name={agent.name} size={22} />}
                  rightSection={
                    selectedAgentID === agent.id && (
                      <IconCheck size={16} aria-hidden />
                    )
                  }
                  label={agent.name}
                  description={agent.description || undefined}
                  styles={{
                    description: {
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    },
                  }}
                  onClick={() => {
                    if (!agentSelectionLocked) onChooseAgent(agent.id);
                  }}
                />
              </Tooltip>
            ))}
          </Box>
        )}
        {sessions.length > 0 && <NavLabel>{t("conversations")}</NavLabel>}
        {matching.map((session) => {
          const href = conversationHref(session.id);
          const waiting = approvalSessions.has(session.id);
          return (
            <NavLink
              key={session.id}
              component="a"
              className={classes["nav-item"]}
              href={href}
              active={session.id === sessionID}
              aria-current={session.id === sessionID ? "page" : undefined}
              title={
                waiting ? `${session.title} · ${t("waiting")}` : session.title
              }
              label={session.title}
              noWrap
              leftSection={<IconMessage size={18} aria-hidden />}
              rightSection={
                waiting && (
                  <Box className={classes.waiting}>
                    <VisuallyHidden>{t("waiting")}</VisuallyHidden>
                  </Box>
                )
              }
              onClick={(event) => navigate(event, href)}
            />
          );
        })}
      </Box>
      <Box className={classes["nav-footer"]}>
        <Menu position="top-start" width="target" withinPortal>
          <Menu.Target>
            <NavLink
              component="button"
              type="button"
              className={classes["nav-item"]}
              label={shell("settings")}
              leftSection={<IconSettings size={18} aria-hidden />}
              rightSection={<IconSelector size={14} aria-hidden />}
            />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              component="a"
              href={historyHref}
              leftSection={<IconHistory size={16} aria-hidden />}
              onClick={(event: MouseEvent<HTMLElement>) =>
                navigate(event, historyHref)
              }
            >
              {t("runHistory")}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconShieldCheck size={16} aria-hidden />}
              onClick={onPermissions}
            >
              {t("savedApprovals")}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item
              leftSection={<IconSettings size={16} aria-hidden />}
              onClick={onSettings}
            >
              {shell("settings")}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </Box>
    </Stack>
  );
}

function NavLabel({ children }: { children: string }) {
  return (
    <Text component="h2" size="xs" c="dimmed" className={classes["nav-label"]}>
      {children}
    </Text>
  );
}
