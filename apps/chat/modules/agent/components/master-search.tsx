"use client";

import {
  ActionIcon,
  Box,
  Group,
  Loader,
  Modal,
  NavLink,
  Skeleton,
  Stack,
  Tabs,
  Text,
  TextInput,
  ThemeIcon,
  useProps,
  VisuallyHidden,
  type ModalProps,
} from "@mantine/core";
import {
  IconCheck,
  IconDownload,
  IconFile,
  IconSearch,
  IconX,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Search } from "@xone/contracts/search";
import type { Session } from "@xone/contracts/session";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { conversationHref } from "../lib/chat-location";
import { downloadArtifact } from "../lib/download-artifact";
import { errorMessage, formatBytes } from "../lib/format";
import { useDebouncedValue } from "../lib/use-debounced-value";
import { AgentAvatar } from "./agent-avatar";
import classes from "./workspace.module.css";

type SearchTab = "all" | "conversations" | "agents" | "files";

export function MasterSearch({
  opened,
  onClose,
  search,
  sessionID,
  selectedAgentID,
  agentSelectionLocked,
  approvalSessions,
  onNavigate,
  onChooseAgent,
}: {
  opened: boolean;
  onClose: () => void;
  search: (query: Search.Query) => Promise<Search.Result>;
  sessionID: string | null;
  selectedAgentID?: string;
  agentSelectionLocked: boolean;
  approvalSessions: ReadonlySet<string>;
  onNavigate: (href: string) => void;
  onChooseAgent: (id: string) => void;
}) {
  const t = useTranslations("Agent");
  // Modal.Root does not read the theme's Modal defaults by itself.
  const { overlayProps, ...modalProps } = useProps("Modal", null, {
    opened,
    onClose,
    size: "44rem",
  } as ModalProps);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("all");
  const [settled, setSettled] = useState<{
    term: string;
    results: Search.Result | null;
    failed: string | null;
  } | null>(null);
  const request = useRef(0);
  const [wasOpened, setWasOpened] = useState(opened);
  const debouncedQuery = useDebouncedValue(query);
  const term = debouncedQuery.trim();
  const loading = settled?.term !== term;
  const results = settled?.results ?? null;
  const failed = settled?.term === term ? settled.failed : null;

  if (wasOpened !== opened) {
    setWasOpened(opened);
    if (!opened) {
      setQuery("");
      setTab("all");
      setSettled(null);
    }
  }

  useEffect(() => {
    if (!opened) return;
    const version = ++request.current;
    let active = true;
    void search(term ? { q: term } : {})
      .then((found) => {
        if (!active || version !== request.current) return;
        setSettled({ term, results: found, failed: null });
      })
      .catch((cause: unknown) => {
        if (!active || version !== request.current) return;
        setSettled({ term, results: null, failed: errorMessage(cause) });
      });
    return () => {
      active = false;
    };
  }, [term, search, opened]);

  const conversationResults = results?.conversations ?? [];
  const agentResults = results?.agents ?? [];
  const fileResults = results?.files ?? [];

  function resultsView(tab: SearchTab) {
    const showConversations =
      (tab === "all" || tab === "conversations") &&
      conversationResults.length > 0;
    const showAgents =
      (tab === "all" || tab === "agents") && agentResults.length > 0;
    const showFiles =
      (tab === "all" || tab === "files") && fileResults.length > 0;
    if (!showConversations && !showAgents && !showFiles)
      return failed ? (
        <Box className={classes["search-state"]}>
          <Text size="sm" c="red" role="alert" title={failed}>
            {t("searchError")}
          </Text>
        </Box>
      ) : loading && !results ? (
        <Box className={classes["search-results"]}>
          <Stack gap="sm" px="xs" py="xs" role="status" aria-busy="true">
            <VisuallyHidden>{t("loadingChat")}</VisuallyHidden>
            {[0, 1, 2, 3].map((row) => (
              <Group key={row} gap="sm" wrap="nowrap" aria-hidden>
                <Skeleton circle height={28} width={28} />
                <Stack gap={6} style={{ flex: 1 }}>
                  <Skeleton height={12} width="42%" radius="sm" />
                  <Skeleton height={10} width="24%" radius="sm" />
                </Stack>
              </Group>
            ))}
          </Stack>
        </Box>
      ) : (
        <Box className={classes["search-state"]}>
          <Stack align="center" gap="xs">
            <ThemeIcon
              variant="subtle"
              color="gray"
              size="lg"
              radius="xl"
              aria-hidden
            >
              <IconSearch size={18} aria-hidden />
            </ThemeIcon>
            <Text size="sm" c="dimmed" role="status">
              {t("searchNoResults")}
            </Text>
          </Stack>
        </Box>
      );
    return (
      <Box className={classes["search-results"]}>
        <Stack gap="md">
          {showConversations && (
            <ResultGroup title={t("searchConversationsTab")}>
              {conversationResults.map((session) => (
                <ConversationResult
                  key={session.id}
                  session={session}
                  sessionID={sessionID}
                  approvalSessions={approvalSessions}
                  onNavigate={onNavigate}
                />
              ))}
            </ResultGroup>
          )}
          {showAgents && (
            <ResultGroup title={t("searchAgentsTab")}>
              {agentResults.map((agent) => (
                <NavLink
                  key={agent.id}
                  component="button"
                  type="button"
                  className={`${classes["nav-item"]} ${classes["search-item"]}`}
                  aria-label={agent.name}
                  aria-description={agent.description || undefined}
                  aria-pressed={selectedAgentID === agent.id}
                  disabled={agentSelectionLocked}
                  aria-disabled={agentSelectionLocked || undefined}
                  tabIndex={agentSelectionLocked ? -1 : undefined}
                  leftSection={<AgentAvatar name={agent.name} size={22} />}
                  rightSection={
                    selectedAgentID === agent.id ? (
                      <IconCheck size={16} aria-hidden />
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
              ))}
            </ResultGroup>
          )}
          {showFiles && (
            <ResultGroup title={t("searchFilesTab")}>
              {fileResults.map((file) => (
                <FileResult key={`${file.runID}:${file.id}`} file={file} />
              ))}
            </ResultGroup>
          )}
        </Stack>
      </Box>
    );
  }

  return (
    <Modal.Root
      {...modalProps}
      styles={{
        content: { borderRadius: "var(--mantine-radius-lg)" },
        header: { borderBottom: "1px solid var(--chat-line)" },
        body: { paddingTop: "var(--mantine-spacing-md)" },
      }}
    >
      <Modal.Overlay {...overlayProps} />
      <Modal.Content>
        <Modal.Header>
          {/* The title names the dialog, so the input stays outside it. */}
          <VisuallyHidden>
            <Modal.Title>{t("search")}</Modal.Title>
          </VisuallyHidden>
          <TextInput
            type="search"
            data-autofocus
            flex={1}
            className={classes["search-input"]}
            aria-label={t("search")}
            placeholder={t("searchPlaceholder")}
            leftSection={<IconSearch size={18} aria-hidden />}
            rightSection={
              query !== "" ? (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="sm"
                  aria-label={t("clear")}
                  onClick={() => setQuery("")}
                >
                  <IconX size={16} aria-hidden />
                </ActionIcon>
              ) : undefined
            }
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Modal.CloseButton />
        </Modal.Header>
        <Modal.Body>
          <Tabs
            value={tab}
            onChange={(value) => setTab((value ?? "all") as SearchTab)}
          >
            <Tabs.List>
              <Tabs.Tab value="all">{t("searchAll")}</Tabs.Tab>
              <Tabs.Tab value="conversations">
                {t("searchConversationsTab")}
              </Tabs.Tab>
              <Tabs.Tab value="agents">{t("searchAgentsTab")}</Tabs.Tab>
              <Tabs.Tab value="files">{t("searchFilesTab")}</Tabs.Tab>
            </Tabs.List>
            <Tabs.Panel value="all" pt="md">
              {resultsView("all")}
            </Tabs.Panel>
            <Tabs.Panel value="conversations" pt="md">
              {resultsView("conversations")}
            </Tabs.Panel>
            <Tabs.Panel value="agents" pt="md">
              {resultsView("agents")}
            </Tabs.Panel>
            <Tabs.Panel value="files" pt="md">
              {resultsView("files")}
            </Tabs.Panel>
          </Tabs>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}

function ResultGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap={6}>
      <Text size="xs" fw={600} c="dimmed" px={4}>
        {title}
      </Text>
      <Box className={classes["search-list"]}>{children}</Box>
    </Stack>
  );
}

function ConversationResult({
  session,
  sessionID,
  approvalSessions,
  onNavigate,
}: {
  session: Session.Info;
  sessionID: string | null;
  approvalSessions: ReadonlySet<string>;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const href = conversationHref(session.id);
  const waiting = approvalSessions.has(session.id);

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

  return (
    <NavLink
      component="a"
      className={`${classes["nav-item"]} ${classes["search-item"]}`}
      href={href}
      active={session.id === sessionID}
      aria-current={session.id === sessionID ? "page" : undefined}
      label={session.title}
      description={session.agent}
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
  );
}

function FileResult({ file }: { file: Search.File }) {
  const t = useTranslations("Agent");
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
      <NavLink
        component="button"
        type="button"
        className={`${classes["nav-item"]} ${classes["search-item"]}`}
        label={file.filename}
        description={`${file.agent} · ${formatBytes(file.sizeBytes)} · ${t("aiGeneratedFile")}`}
        noWrap
        disabled={state === "downloading"}
        leftSection={
          <ThemeIcon
            variant="light"
            color="gray"
            size="md"
            radius="md"
            aria-hidden
          >
            <IconFile size={16} aria-hidden />
          </ThemeIcon>
        }
        rightSection={
          state === "downloading" ? (
            <Loader size={16} aria-hidden />
          ) : (
            <IconDownload size={16} aria-hidden />
          )
        }
        onClick={() => void download()}
      />
      {state === "failed" && (
        <Text size="xs" c="red" role="alert" px="sm" pb="xs">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}
