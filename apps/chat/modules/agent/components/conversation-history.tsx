"use client";

import {
  Accordion,
  ActionIcon,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  NavLink,
  Select,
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
  IconSelector,
  IconSettings,
  IconShieldCheck,
  IconDots,
  IconEdit,
  IconPin,
  IconArchive,
  IconTrash,
  IconArchiveOff,
  IconPinFilled,
} from "@tabler/icons-react";
import { useLocalStorage } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";
import type { Session } from "@xone/contracts/session";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { AgentAvatar } from "./agent-avatar";
import { conversationHref, historyHref } from "../lib/chat-location";
import classes from "./workspace.module.css";

const SESSION_PAGE_SIZE = 25;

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
  onUpdateSession,
  onDeleteSession,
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
  onUpdateSession: (id: string, input: Session.UpdateInput) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const shell = useTranslations("Shell");
  const [query, setQuery] = useState("");
  const [agentFilter, setAgentFilter] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [openSections, setOpenSections] = useState<string[]>([
    "agents",
    "sessions",
  ]);
  const [pinnedAgents, setPinnedAgents] = useLocalStorage<string[]>({
    key: "chat-pinned-agents",
    defaultValue: [],
  });
  const [sessionPage, setSessionPage] = useState(1);
  const [renaming, setRenaming] = useState<Session.Info | null>(null);
  const [deleting, setDeleting] = useState<Session.Info | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [pending, setPending] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setSessionPage((page) => page + 1);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const term = query.trim().toLowerCase();
  const visibleSessions = sessions.filter(
    (session) => session.archived === showArchived,
  );
  const filteredSessions = (
    agentFilter
      ? visibleSessions.filter((session) => session.agentID === agentFilter)
      : visibleSessions
  ).filter(
    (session) =>
      !term ||
      session.title.toLowerCase().includes(term) ||
      session.agent.toLowerCase().includes(term),
  );
  const sessionAgents = [
    ...new Map(
      sessions.map((session) => [
        session.agentID,
        { value: session.agentID, label: session.agent },
      ]),
    ).values(),
  ];
  const matching = filteredSessions.slice(0, sessionPage * SESSION_PAGE_SIZE);
  const hasMoreSessions = matching.length < filteredSessions.length;
  const orderedAgents = [...agents].sort(
    (a, b) =>
      Number(pinnedAgents.includes(b.id)) - Number(pinnedAgents.includes(a.id)),
  );
  function toggleAgentPin(id: string) {
    setPinnedAgents((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [id, ...current],
    );
  }
  const archivedCount = sessions.filter((session) => session.archived).length;

  function startRename(session: Session.Info) {
    setRenaming(session);
    setTitleDraft(session.title);
  }

  async function submitRename() {
    const title = titleDraft.trim();
    if (!renaming || !title || title === renaming.title)
      return setRenaming(null);
    setPending(true);
    await onUpdateSession(renaming.id, { title }).finally(() =>
      setPending(false),
    );
    setRenaming(null);
  }

  async function submitDelete() {
    if (!deleting) return;
    setPending(true);
    await onDeleteSession(deleting.id).finally(() => setPending(false));
    setDeleting(null);
  }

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
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setSessionPage(1);
            }}
          />
        )}
        {term && matching.length === 0 && (
          <Text size="sm" c="dimmed" mt="xs" px="xs" role="status">
            {t("noMatchingConversations")}
          </Text>
        )}
      </Box>
      <Box className={classes["history-list"]}>
        <Accordion
          multiple
          value={openSections}
          onChange={setOpenSections}
          chevronPosition="right"
          chevronIconSize={12}
          chevronSize={12}
          classNames={{ control: classes["section-control"] }}
          styles={{
            item: { border: 0 },
            control: {
              paddingInline: "var(--mantine-spacing-xs)",
              borderRadius: "var(--mantine-radius-sm)",
              justifyContent: "flex-end",
            },
            label: { paddingBlock: 4, flex: "0 1 auto" },
            chevron: { marginInlineStart: 6 },
            content: { padding: 0 },
          }}
        >
          {agents.length > 0 && (
            <Accordion.Item value="agents" mb="md">
              <Accordion.Control c="dimmed">
                <Text component="span" size="xs" fw={600}>
                  {t("catalog")}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                {orderedAgents.map((agent) => (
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
                        <Group gap={4} wrap="nowrap">
                          {pinnedAgents.includes(agent.id) && (
                            <IconPinFilled size={13} aria-hidden />
                          )}
                          {selectedAgentID === agent.id && (
                            <IconCheck size={16} aria-hidden />
                          )}
                          <Menu withinPortal position="right-start">
                            <Menu.Target>
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                size="sm"
                                aria-label={t("agentActions")}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                              >
                                <IconDots size={16} aria-hidden />
                              </ActionIcon>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                leftSection={<IconPin size={15} />}
                                onClick={() => toggleAgentPin(agent.id)}
                              >
                                {pinnedAgents.includes(agent.id)
                                  ? t("unpinAgent")
                                  : t("pinAgent")}
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        </Group>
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
              </Accordion.Panel>
            </Accordion.Item>
          )}
          {(sessions.length > 0 || archivedCount > 0) && (
            <Accordion.Item value="sessions">
              <Accordion.Control c="dimmed">
                <Text component="span" size="xs" fw={600}>
                  {showArchived
                    ? t("archivedConversations")
                    : t("conversations")}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                {archivedCount > 0 && (
                  <Group justify="flex-end" mb={4}>
                    <Button
                      variant="subtle"
                      size="compact-xs"
                      onClick={() => {
                        setShowArchived((current) => !current);
                        setSessionPage(1);
                      }}
                    >
                      {showArchived ? t("showRecents") : t("showArchived")}
                    </Button>
                  </Group>
                )}
                {sessionAgents.length > 1 && (
                  <Select
                    size="xs"
                    clearable
                    mb={4}
                    aria-label={t("filterByAgent")}
                    placeholder={t("filterByAgent")}
                    data={sessionAgents}
                    value={agentFilter}
                    onChange={(value) => {
                      setAgentFilter(value);
                      setSessionPage(1);
                    }}
                  />
                )}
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
                      aria-current={
                        session.id === sessionID ? "page" : undefined
                      }
                      title={
                        waiting
                          ? `${session.title} · ${t("waiting")}`
                          : session.title
                      }
                      label={session.title}
                      noWrap
                      rightSection={
                        <Group gap={4} wrap="nowrap">
                          {waiting && (
                            <Box className={classes.waiting}>
                              <VisuallyHidden>{t("waiting")}</VisuallyHidden>
                            </Box>
                          )}
                          <Menu withinPortal position="right-start">
                            <Menu.Target>
                              <ActionIcon
                                variant="subtle"
                                color="gray"
                                size="sm"
                                aria-label={t("sessionActions")}
                                onClick={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                              >
                                <IconDots size={16} aria-hidden />
                              </ActionIcon>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                leftSection={<IconEdit size={15} />}
                                onClick={() => startRename(session)}
                              >
                                {t("renameSession")}
                              </Menu.Item>
                              <Menu.Item
                                leftSection={<IconPin size={15} />}
                                onClick={() =>
                                  void onUpdateSession(session.id, {
                                    pinned: !session.pinned,
                                  })
                                }
                              >
                                {session.pinned
                                  ? t("unpinSession")
                                  : t("pinSession")}
                              </Menu.Item>
                              <Menu.Item
                                leftSection={
                                  session.archived ? (
                                    <IconArchiveOff size={15} />
                                  ) : (
                                    <IconArchive size={15} />
                                  )
                                }
                                onClick={() =>
                                  void onUpdateSession(session.id, {
                                    archived: !session.archived,
                                  })
                                }
                              >
                                {session.archived
                                  ? t("unarchiveSession")
                                  : t("archiveSession")}
                              </Menu.Item>
                              <Menu.Divider />
                              <Menu.Item
                                color="red"
                                leftSection={<IconTrash size={15} />}
                                onClick={() => setDeleting(session)}
                              >
                                {t("deleteSession")}
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        </Group>
                      }
                      onClick={(event) => navigate(event, href)}
                    />
                  );
                })}
                {hasMoreSessions && <Box ref={loadMoreRef} h={1} aria-hidden />}
              </Accordion.Panel>
            </Accordion.Item>
          )}
        </Accordion>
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
      <Modal
        opened={renaming !== null}
        onClose={() => setRenaming(null)}
        title={t("renameSession")}
        centered
      >
        <TextInput
          data-autofocus
          label={t("sessionTitle")}
          value={titleDraft}
          maxLength={200}
          onChange={(event) => setTitleDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void submitRename();
          }}
        />
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setRenaming(null)}>
            {t("cancel")}
          </Button>
          <Button
            loading={pending}
            disabled={!titleDraft.trim()}
            onClick={() => void submitRename()}
          >
            {t("save")}
          </Button>
        </Group>
      </Modal>
      <Modal
        opened={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("deleteSession")}
        centered
      >
        <Text size="sm">{t("deleteSessionConfirm")}</Text>
        <Group justify="flex-end" mt="md">
          <Button variant="default" onClick={() => setDeleting(null)}>
            {t("cancel")}
          </Button>
          <Button
            color="red"
            loading={pending}
            onClick={() => void submitDelete()}
          >
            {t("deleteSession")}
          </Button>
        </Group>
      </Modal>
    </Stack>
  );
}
