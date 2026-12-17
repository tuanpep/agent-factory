"use client";

import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Paper,
  Select,
  Skeleton,
  Stack,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import {
  IconDownload,
  IconFile,
  IconHistory,
  IconMessageCircle,
  IconSearch,
} from "@tabler/icons-react";
import type { Agent } from "@xone/contracts/agent";
import type { Artifact } from "@xone/contracts/artifact";
import type { Session } from "@xone/contracts/session";
import { useFormatter, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";

import { client } from "@/modules/auth/client";
import { conversationHref } from "../lib/chat-location";
import { downloadArtifact } from "../lib/download-artifact";
import { errorMessage, formatBytes } from "../lib/format";
import { useDebouncedValue } from "../lib/use-debounced-value";
import { AgentAvatar } from "./agent-avatar";
import classes from "./workspace.module.css";

type LibraryTab = "recents" | "artifacts" | "chats";
type TimeRange = Session.TimeRange;
type Status = "loading" | "ready" | "failed";
type RecentItem =
  | { kind: "chat"; key: string; at: string; session: Session.Info }
  | { kind: "artifact"; key: string; at: string; file: Artifact.Entry };

const ARTIFACT_PAGE_SIZE = 50;
const CHAT_PAGE_SIZE = 25;
const RECENT_PAGE_SIZE = 8;
const SKELETON_ROWS = [0, 1, 2, 3, 4];

export function LibraryPage({
  agents,
  onNavigate,
}: {
  agents: Agent.Summary[];
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const [tab, setTab] = useState<LibraryTab>("recents");
  const [query, setQuery] = useState("");
  const search = useDebouncedValue(query.trim());
  const [agentID, setAgentID] = useState<string | null>(null);
  const [time, setTime] = useState<TimeRange>("any");
  const agentOptions = agents.map((agent) => ({
    value: agent.id,
    label: agent.name,
  }));
  const filtered =
    query.trim() !== "" || time !== "any" || (tab === "chats" && agentID);

  function chooseTab(next: LibraryTab) {
    setTab(next);
    if (next !== "chats") setAgentID(null);
  }

  return (
    <Box
      className={classes.scroll}
      component="section"
      aria-label={t("library")}
    >
      <Stack className={classes["library-page"]} gap="md">
        <Tabs
          value={tab}
          onChange={(value) => chooseTab((value ?? "recents") as LibraryTab)}
        >
          <Tabs.List>
            <Tabs.Tab
              value="recents"
              leftSection={<IconHistory size={15} aria-hidden />}
            >
              {t("libraryRecents")}
            </Tabs.Tab>
            <Tabs.Tab
              value="artifacts"
              leftSection={<IconFile size={15} aria-hidden />}
            >
              {t("libraryArtifacts")}
            </Tabs.Tab>
            <Tabs.Tab
              value="chats"
              leftSection={<IconMessageCircle size={15} aria-hidden />}
            >
              {t("libraryChats")}
            </Tabs.Tab>
          </Tabs.List>
          <Paper
            className={classes["library-toolbar"]}
            withBorder
            radius="lg"
            p="sm"
            mt="md"
          >
            <Group gap="xs" align="center" wrap="wrap">
              <TextInput
                type="search"
                size="sm"
                className={classes["library-search"]}
                aria-label={t("search")}
                placeholder={t("librarySearchPlaceholder")}
                leftSection={<IconSearch size={16} aria-hidden />}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              {tab === "chats" && agentOptions.length > 0 && (
                <Select
                  size="sm"
                  aria-label={t("filterByAgent")}
                  placeholder={t("anyAgent")}
                  clearable
                  data={agentOptions}
                  value={agentID}
                  onChange={setAgentID}
                  w="11rem"
                />
              )}
              <Select
                size="sm"
                aria-label={t("filterTime")}
                allowDeselect={false}
                data={[
                  { value: "any", label: t("timeAny") },
                  { value: "today", label: t("timeToday") },
                  { value: "week", label: t("timeWeek") },
                  { value: "month", label: t("timeMonth") },
                ]}
                value={time}
                onChange={(value) => setTime((value ?? "any") as TimeRange)}
                w="10rem"
              />
              {filtered && (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  onClick={() => {
                    setQuery("");
                    setAgentID(null);
                    setTime("any");
                  }}
                >
                  {t("clearFilters")}
                </Button>
              )}
            </Group>
          </Paper>
          <Tabs.Panel value="recents" pt="md">
            {tab === "recents" && (
              <RecentsPanel
                query={search}
                time={time}
                onNavigate={onNavigate}
              />
            )}
          </Tabs.Panel>
          <Tabs.Panel value="artifacts" pt="md">
            {tab === "artifacts" && (
              <ArtifactsPanel
                query={search}
                time={time}
                onNavigate={onNavigate}
              />
            )}
          </Tabs.Panel>
          <Tabs.Panel value="chats" pt="md">
            {tab === "chats" && (
              <ChatsPanel
                query={search}
                agentID={agentID}
                time={time}
                onNavigate={onNavigate}
              />
            )}
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Box>
  );
}

function RecentsPanel({
  query,
  time,
  onNavigate,
}: {
  query: string;
  time: TimeRange;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const [items, setItems] = useState<RecentItem[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const alive = useRef(false);

  const load = useCallback(async () => {
    const version = ++request.current;
    setStatus("loading");
    setError(null);
    try {
      const [sessions, artifacts] = await Promise.all([
        client.session.list({
          ...(query ? { q: query } : {}),
          time,
          archived: "false",
          limit: RECENT_PAGE_SIZE,
          offset: 0,
        }),
        client.artifact.list({
          ...(query ? { q: query } : {}),
          time,
          limit: RECENT_PAGE_SIZE,
          offset: 0,
        }),
      ]);
      if (!alive.current || version !== request.current) return;
      setItems(
        [
          ...sessions.items.map((session): RecentItem => ({
            kind: "chat",
            key: `chat:${session.id}`,
            at: session.updatedAt,
            session,
          })),
          ...artifacts.items.map((file): RecentItem => ({
            kind: "artifact",
            key: `artifact:${file.runID}:${file.id}`,
            at: file.createdAt,
            file,
          })),
        ]
          .toSorted((a, b) => b.at.localeCompare(a.at))
          .slice(0, RECENT_PAGE_SIZE * 2),
      );
      setStatus("ready");
    } catch (cause) {
      if (!alive.current || version !== request.current) return;
      setError(errorMessage(cause));
      setStatus("failed");
    }
  }, [query, time]);

  useEffect(() => {
    let active = true;
    alive.current = false;
    queueMicrotask(() => {
      if (!active) return;
      alive.current = true;
      void load();
    });
    return () => {
      active = false;
      alive.current = false;
    };
  }, [load]);

  if (status === "loading") return <PanelSkeleton />;
  if (status === "failed")
    return <PanelError message={error ?? ""} onRetry={() => void load()} />;
  if (items.length === 0)
    return (
      <EmptyState
        label={t("noRecent")}
        actionLabel={t("newChat")}
        onAction={() => onNavigate("/")}
      />
    );
  return (
    <Box className={classes["library-list"]}>
      {items.map((item) =>
        item.kind === "chat" ? (
          <ChatRow
            key={item.key}
            session={item.session}
            onNavigate={onNavigate}
          />
        ) : (
          <ArtifactRow key={item.key} file={item.file} />
        ),
      )}
    </Box>
  );
}

function ArtifactsPanel({
  query,
  time,
  onNavigate,
}: {
  query: string;
  time: TimeRange;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const [items, setItems] = useState<Artifact.Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const alive = useRef(false);

  const load = useCallback(
    async (offset: number, append: boolean) => {
      const version = ++request.current;
      if (append) {
        setLoadingMore(true);
        setError(null);
      } else {
        setStatus("loading");
        setError(null);
      }
      try {
        const page = await client.artifact.list({
          ...(query ? { q: query } : {}),
          time,
          limit: ARTIFACT_PAGE_SIZE,
          offset,
        });
        if (!alive.current || version !== request.current) return;
        setItems((current) =>
          append
            ? [
                ...current,
                ...page.items.filter(
                  (item) =>
                    !current.some(
                      (existing) =>
                        existing.runID === item.runID &&
                        existing.id === item.id,
                    ),
                ),
              ]
            : page.items,
        );
        setTotal(page.total);
        setStatus("ready");
      } catch (cause) {
        if (!alive.current || version !== request.current) return;
        setError(errorMessage(cause));
        if (!append) setStatus("failed");
      } finally {
        if (alive.current && version === request.current) setLoadingMore(false);
      }
    },
    [query, time],
  );

  useEffect(() => {
    let active = true;
    alive.current = false;
    queueMicrotask(() => {
      if (!active) return;
      alive.current = true;
      void load(0, false);
    });
    return () => {
      active = false;
      alive.current = false;
    };
  }, [load]);

  if (status === "loading") return <PanelSkeleton />;
  if (status === "failed")
    return (
      <PanelError message={error ?? ""} onRetry={() => void load(0, false)} />
    );
  if (items.length === 0)
    return (
      <EmptyState
        label={t("noArtifacts")}
        actionLabel={t("newChat")}
        onAction={() => onNavigate("/")}
      />
    );
  return (
    <Stack gap="sm">
      <Box className={classes["library-list"]}>
        {items.map((file) => (
          <ArtifactRow key={`${file.runID}:${file.id}`} file={file} />
        ))}
      </Box>
      {error && (
        <PanelError
          message={error}
          onRetry={() => void load(items.length, true)}
        />
      )}
      {items.length < total && !error && (
        <Button
          variant="light"
          loading={loadingMore}
          onClick={() => void load(items.length, true)}
        >
          {t("loadMore")}
        </Button>
      )}
    </Stack>
  );
}

function ChatsPanel({
  query,
  agentID,
  time,
  onNavigate,
}: {
  query: string;
  agentID: string | null;
  time: TimeRange;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const [items, setItems] = useState<Session.Info[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef(0);
  const alive = useRef(false);

  const load = useCallback(
    async (offset: number, append: boolean) => {
      const version = ++request.current;
      if (append) {
        setLoadingMore(true);
        setError(null);
      } else {
        setStatus("loading");
        setError(null);
      }
      try {
        const page = await client.session.list({
          ...(query ? { q: query } : {}),
          ...(agentID ? { agentIDs: agentID } : {}),
          time,
          archived: "false",
          limit: CHAT_PAGE_SIZE,
          offset,
        });
        if (!alive.current || version !== request.current) return;
        setItems((current) =>
          append
            ? [
                ...current,
                ...page.items.filter(
                  (item) =>
                    !current.some((existing) => existing.id === item.id),
                ),
              ]
            : page.items,
        );
        setTotal(page.total);
        setStatus("ready");
      } catch (cause) {
        if (!alive.current || version !== request.current) return;
        setError(errorMessage(cause));
        if (!append) setStatus("failed");
      } finally {
        if (alive.current && version === request.current) setLoadingMore(false);
      }
    },
    [query, agentID, time],
  );

  useEffect(() => {
    let active = true;
    alive.current = false;
    queueMicrotask(() => {
      if (!active) return;
      alive.current = true;
      void load(0, false);
    });
    return () => {
      active = false;
      alive.current = false;
    };
  }, [load]);

  if (status === "loading") return <PanelSkeleton />;
  if (status === "failed")
    return (
      <PanelError message={error ?? ""} onRetry={() => void load(0, false)} />
    );
  if (items.length === 0)
    return (
      <EmptyState
        label={t("noChats")}
        actionLabel={t("newChat")}
        onAction={() => onNavigate("/")}
      />
    );
  return (
    <Stack gap="sm">
      <Box className={classes["library-list"]}>
        {items.map((session) => (
          <ChatRow key={session.id} session={session} onNavigate={onNavigate} />
        ))}
      </Box>
      {error && (
        <PanelError
          message={error}
          onRetry={() => void load(items.length, true)}
        />
      )}
      {items.length < total && !error && (
        <Button
          variant="light"
          loading={loadingMore}
          onClick={() => void load(items.length, true)}
        >
          {t("loadMore")}
        </Button>
      )}
    </Stack>
  );
}

function PanelSkeleton() {
  const t = useTranslations("Agent");
  return (
    <Box className={classes["library-list"]}>
      <Stack gap="sm" p="md" role="status" aria-busy="true">
        <VisuallyHidden>{t("loadingLibrary")}</VisuallyHidden>
        {SKELETON_ROWS.map((row) => (
          <Group key={row} gap="sm" wrap="nowrap">
            <Skeleton circle height={28} width={28} />
            <Stack gap={6} flex={1}>
              <Skeleton height={14} width="45%" radius="sm" />
              <Skeleton height={10} width="25%" radius="sm" />
            </Stack>
          </Group>
        ))}
      </Stack>
    </Box>
  );
}

function PanelError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const t = useTranslations("Agent");
  return (
    <Alert color="red" title={t("libraryError")}>
      <Text size="sm">{message}</Text>
      <Button variant="subtle" size="compact-sm" onClick={onRetry}>
        {t("retry")}
      </Button>
    </Alert>
  );
}

function EmptyState({
  label,
  actionLabel,
  onAction,
}: {
  label: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <Box className={classes["library-empty"]}>
      <Stack align="center" gap="sm">
        <Text size="sm" c="dimmed">
          {label}
        </Text>
        <Button variant="light" size="xs" onClick={onAction}>
          {actionLabel}
        </Button>
      </Stack>
    </Box>
  );
}

function ArtifactRow({ file }: { file: Artifact.Entry }) {
  const t = useTranslations("Agent");
  const format = useFormatter();
  const [state, setState] = useState<"downloading" | "failed" | null>(null);

  async function download() {
    setState("downloading");
    try {
      await downloadArtifact(file.runID, file);
      setState(null);
    } catch {
      setState("failed");
    }
  }

  return (
    <Stack gap={0}>
      <UnstyledButton
        className={classes["library-item"]}
        aria-label={t("downloadArtifactNamed", { filename: file.filename })}
        disabled={state === "downloading"}
        onClick={() => void download()}
      >
        <ThemeIcon
          variant="light"
          color="gray"
          size="lg"
          radius="md"
          aria-hidden
        >
          <IconFile size={18} aria-hidden />
        </ThemeIcon>
        <Stack gap={2} flex={1} miw={0}>
          <Text size="sm" fw={500} truncate>
            {file.filename}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {[
              file.agent,
              formatBytes(file.sizeBytes),
              format.dateTime(new Date(file.createdAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </Stack>
        {state === "downloading" ? (
          <Loader size={16} aria-hidden />
        ) : (
          <IconDownload size={16} aria-hidden style={{ flex: "none" }} />
        )}
      </UnstyledButton>
      {state === "failed" && (
        <Text size="xs" c="red" role="alert" px="md" pb="xs">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}

function ChatRow({
  session,
  onNavigate,
}: {
  session: Session.Info;
  onNavigate: (href: string) => void;
}) {
  const format = useFormatter();
  const href = conversationHref(session.id);

  function open(event: MouseEvent<HTMLElement>) {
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

  return (
    <UnstyledButton
      component="a"
      href={href}
      className={classes["library-item"]}
      onClick={open}
    >
      <AgentAvatar name={session.agent} size={28} />
      <Stack gap={2} flex={1} miw={0}>
        <Text size="sm" fw={500} truncate>
          {session.title}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {[
            session.agent,
            format.dateTime(new Date(session.updatedAt), {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </Stack>
    </UnstyledButton>
  );
}
