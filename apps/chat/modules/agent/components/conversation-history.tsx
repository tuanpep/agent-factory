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
  Skeleton,
  Stack,
  Text,
  TextInput,
  VisuallyHidden,
} from "@mantine/core";
import {
  IconBrain,
  IconCheck,
  IconChevronDown,
  IconHistory,
  IconLibrary,
  IconRobot,
  IconPlus,
  IconSelector,
  IconSettings,
  IconShieldCheck,
  IconShieldLock,
  IconUserCircle,
  IconDots,
  IconEdit,
  IconPin,
  IconArchive,
  IconTrash,
  IconArchiveOff,
  IconPinFilled,
  IconSearch,
  IconUsers,
  IconInbox,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Agent } from "@xone/contracts/agent";
import type { Session } from "@xone/contracts/session";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { client } from "@/modules/auth/client";
import { AgentAvatar } from "./agent-avatar";
import { SessionFilterPopover } from "./session-filter-popover";
import {
  conversationHref,
  historyHref,
  libraryHref,
} from "../lib/chat-location";
import { countActiveFilters, type SessionFilter } from "../lib/session-filter";
import { FROM_KEY } from "../lib/personal-agent";
import classes from "./workspace.module.css";

export function ConversationHistory({
  agents,
  selectedAgentID,
  agentSelectionLocked,
  pinnedAgents,
  onChooseAgent,
  onToggleAgentPin,
  sessions,
  sessionsTotal,
  sessionCounts,
  sessionFilter,
  showArchived,
  sessionID,
  history,
  library,
  loading,
  approvalSessions,
  onNavigate,
  onSearch,
  onSettings,
  onSecurity,
  onPermissions,
  onMemory,
  onFilterChange,
  onShowArchivedChange,
  onLoadMore,
  onUpdateSession,
  onDeleteSession,
}: {
  agents: Agent.Summary[];
  selectedAgentID?: string;
  agentSelectionLocked: boolean;
  pinnedAgents: string[];
  onChooseAgent: (id: string) => void;
  onToggleAgentPin: (id: string) => void;
  sessions: Session.Info[];
  sessionsTotal: number;
  sessionCounts: { active: number; archived: number };
  sessionFilter: SessionFilter;
  showArchived: boolean;
  sessionID: string | null;
  history: boolean;
  library: boolean;
  loading: boolean;
  approvalSessions: ReadonlySet<string>;
  onNavigate: (href: string) => void;
  onSearch: () => void;
  onSettings: () => void;
  onSecurity: () => void;
  onPermissions: () => void;
  onMemory: () => void;
  onFilterChange: (filter: SessionFilter) => void;
  onShowArchivedChange: (show: boolean) => void;
  onLoadMore: () => void;
  onUpdateSession: (id: string, input: Session.UpdateInput) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
}) {
  const t = useTranslations("Agent");
  const shell = useTranslations("Shell");
  const [openSections, setOpenSections] = useState<string[]>([
    "agents",
    "sessions",
  ]);
  const [renaming, setRenaming] = useState<Session.Info | null>(null);
  const [deleting, setDeleting] = useState<Session.Info | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [pending, setPending] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [canMake, setCanMake] = useState(false);
  useEffect(() => {
    let current = true;
    // Without an answer the action stays hidden.
    client.agent
      .personalRights()
      .then((rights) => current && setCanMake(rights.create))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  /** The first thing asked describes the job; the maker shows it for review before anything happens. */
  async function makeFrom(id: string) {
    const found = await client.session.get(id).catch(() => undefined);
    const first = found?.runs.toSorted((a, b) => a.id.localeCompare(b.id))[0];
    if (first?.task) sessionStorage.setItem(FROM_KEY, first.task);
    window.location.assign("/agents/new");
  }
  const activeFilters = countActiveFilters(sessionFilter);
  const sessionAgents = agents.map((agent) => ({
    value: agent.id,
    label: agent.name,
  }));
  const hasMoreSessions = sessions.length < sessionsTotal;
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) onLoadMore();
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [onLoadMore, hasMoreSessions, sessions.length]);
  const orderedAgents = [
    ...pinnedAgents.flatMap((id) => agents.filter((agent) => agent.id === id)),
    ...agents.filter((agent) => !pinnedAgents.includes(agent.id)),
  ];

  function updateFilter(next: SessionFilter) {
    onFilterChange(next);
  }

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

  const startingChat = !history && !library && sessionID === null;
  const [leads, setLeads] = useState(false);
  useEffect(() => {
    void client.teamView
      .led()
      .then((found) => setLeads(found.teams.length > 0))
      .catch(() => setLeads(false));
  }, []);
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let current = true;
    const refresh = () => {
      void client.inbox
        .count()
        .then((count) => {
          if (current) setWaiting(count.waiting);
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <Stack
      className={classes.history}
      component="nav"
      aria-label={t("historyLabel")}
      gap={0}
    >
      <Box className={classes["nav-group"]}>
        <Stack gap={2}>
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
          <NavLink
            component="button"
            type="button"
            className={classes["nav-item"]}
            label={t("search")}
            leftSection={<IconSearch size={18} aria-hidden />}
            aria-haspopup="dialog"
            onClick={onSearch}
          />
          <NavLink
            component="a"
            className={classes["nav-item"]}
            href={libraryHref}
            active={library}
            aria-current={library ? "page" : undefined}
            label={t("library")}
            leftSection={<IconLibrary size={18} aria-hidden />}
            onClick={(event) => navigate(event, libraryHref)}
          />
          <NavLink
            component="a"
            className={classes["nav-item"]}
            href="/directory"
            label={t("directory")}
            leftSection={<IconLibrary size={18} aria-hidden />}
          />
          {leads ? (
            <NavLink
              component="a"
              className={classes["nav-item"]}
              href="/team"
              label={t("myTeam")}
              leftSection={<IconUsers size={18} aria-hidden />}
            />
          ) : null}
          <NavLink
            component="a"
            className={classes["nav-item"]}
            href="/projects"
            label={t("projects")}
            leftSection={<IconLibrary size={18} aria-hidden />}
          />
          <NavLink
            component="a"
            className={classes["nav-item"]}
            href="/requests"
            label={t("requests")}
            leftSection={<IconRobot size={18} aria-hidden />}
          />
          <NavLink
            component="a"
            className={classes["nav-item"]}
            href="/inbox"
            label={
              waiting > 0 ? t("inboxCount", { count: waiting }) : t("inbox")
            }
            leftSection={<IconInbox size={18} aria-hidden />}
          />
        </Stack>
      </Box>
      <Box className={classes["history-list"]}>
        {loading ? (
          <Stack gap="sm" px="xs" py="xs" role="status" aria-busy="true">
            <VisuallyHidden>{t("loadingSidebar")}</VisuallyHidden>
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <Group key={row} gap="xs" wrap="nowrap">
                <Skeleton circle height={22} width={22} />
                <Skeleton height={12} radius="sm" style={{ flex: 1 }} />
              </Group>
            ))}
          </Stack>
        ) : (
          <Accordion
            multiple
            value={openSections}
            onChange={setOpenSections}
            chevronPosition="right"
            chevron={<IconChevronDown size={14} stroke={1.75} aria-hidden />}
            chevronSize={14}
            classNames={{ control: classes["section-control"] }}
            styles={{
              item: { border: 0 },
              control: {
                paddingInline: "var(--mantine-spacing-sm)",
                borderRadius: "var(--mantine-radius-sm)",
                justifyContent: "flex-end",
                alignItems: "center",
              },
              label: {
                paddingBlock: 4,
                flex: "0 1 auto",
                display: "flex",
                alignItems: "center",
              },
              chevron: { marginInlineStart: 4, alignItems: "center" },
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
                    <Box key={agent.id} className={classes["nav-row"]}>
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
                        leftSection={
                          <AgentAvatar name={agent.name} size={22} />
                        }
                        rightSection={
                          pinnedAgents.includes(agent.id) ||
                          selectedAgentID === agent.id ? (
                            <Group gap={4} wrap="nowrap">
                              {pinnedAgents.includes(agent.id) && (
                                <IconPinFilled size={13} aria-hidden />
                              )}
                              {selectedAgentID === agent.id && (
                                <IconCheck size={16} aria-hidden />
                              )}
                            </Group>
                          ) : undefined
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
                      <Menu withinPortal position="right-start">
                        <Menu.Target>
                          <ActionIcon
                            className={classes["item-menu"]}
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
                            onClick={() => onToggleAgentPin(agent.id)}
                          >
                            {pinnedAgents.includes(agent.id)
                              ? t("unpinAgent")
                              : t("pinAgent")}
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Box>
                  ))}
                </Accordion.Panel>
              </Accordion.Item>
            )}
            {(sessionCounts.active > 0 ||
              sessionCounts.archived > 0 ||
              sessions.length > 0 ||
              showArchived) && (
              <Accordion.Item value="sessions">
                <Group gap={4} wrap="nowrap">
                  <Box flex={1} miw={0}>
                    <Accordion.Control c="dimmed">
                      <Text component="span" size="xs" fw={600}>
                        {showArchived
                          ? t("archivedConversations")
                          : t("conversations")}
                      </Text>
                    </Accordion.Control>
                  </Box>
                  <SessionFilterPopover
                    filter={sessionFilter}
                    agents={sessionAgents}
                    onChange={updateFilter}
                  />
                </Group>
                <Accordion.Panel>
                  {(sessionCounts.archived > 0 || showArchived) && (
                    <Group justify="flex-end" mb={4}>
                      <Button
                        variant="subtle"
                        size="compact-xs"
                        onClick={() => onShowArchivedChange(!showArchived)}
                      >
                        {showArchived ? t("showRecents") : t("showArchived")}
                      </Button>
                    </Group>
                  )}
                  {sessions.length === 0 && activeFilters > 0 && (
                    <Text size="sm" c="dimmed" mt="xs" px="xs" role="status">
                      {t("noMatchingConversations")}
                    </Text>
                  )}
                  {sessions.map((session) => {
                    const href = conversationHref(session.id);
                    const waiting = approvalSessions.has(session.id);
                    return (
                      <Box key={session.id} className={classes["nav-row"]}>
                        <NavLink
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
                            waiting ? (
                              <Box className={classes.waiting}>
                                <VisuallyHidden>{t("waiting")}</VisuallyHidden>
                              </Box>
                            ) : undefined
                          }
                          onClick={(event) => navigate(event, href)}
                        />
                        <Menu withinPortal position="right-start">
                          <Menu.Target>
                            <ActionIcon
                              className={classes["item-menu"]}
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
                            {canMake ? (
                              <Menu.Item
                                leftSection={<IconPlus size={15} />}
                                onClick={() => void makeFrom(session.id)}
                              >
                                {t("makeAgent")}
                              </Menu.Item>
                            ) : null}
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
                      </Box>
                    );
                  })}
                  {hasMoreSessions && (
                    <Box ref={loadMoreRef} h={1} aria-hidden />
                  )}
                </Accordion.Panel>
              </Accordion.Item>
            )}
          </Accordion>
        )}
      </Box>
      <Box className={classes["nav-footer"]}>
        <Menu position="top-start" width="target" withinPortal>
          <Menu.Target>
            <NavLink
              component="button"
              type="button"
              className={classes["nav-item"]}
              label={t("menu")}
              leftSection={<IconDots size={18} aria-hidden />}
              rightSection={<IconSelector size={14} aria-hidden />}
            />
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>{t("menuActivity")}</Menu.Label>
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
            <Menu.Item
              leftSection={<IconBrain size={16} aria-hidden />}
              onClick={onMemory}
            >
              {t("memory")}
            </Menu.Item>
            <Menu.Divider />
            <Menu.Label>{t("menuPreferences")}</Menu.Label>
            <Menu.Item
              leftSection={<IconShieldLock size={16} aria-hidden />}
              onClick={onSecurity}
            >
              {t("security")}
            </Menu.Item>
            <Menu.Item
              leftSection={<IconSettings size={16} aria-hidden />}
              onClick={onSettings}
            >
              {shell("settings")}
            </Menu.Item>
            <Menu.Item
              component="a"
              href="/account"
              leftSection={<IconUserCircle size={16} aria-hidden />}
            >
              {t("menuAccount")}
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
            variant="filled"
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
            variant="filled"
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
