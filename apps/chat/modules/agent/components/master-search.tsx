"use client";

import {
  Box,
  Loader,
  NavLink,
  Stack,
  Tabs,
  Text,
  TextInput,
  VisuallyHidden,
} from "@mantine/core";
import { IconCheck, IconDownload, IconFile } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Search } from "@xone/contracts/search";
import type { Session } from "@xone/contracts/session";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { conversationHref } from "../lib/chat-location";
import { downloadArtifact } from "../lib/download-artifact";
import { errorMessage, formatBytes } from "../lib/format";
import { useDebouncedValue } from "../lib/use-debounced-value";
import { AgentAvatar } from "./agent-avatar";
import classes from "./workspace.module.css";

type SearchTab = "all" | "conversations" | "agents" | "files";

export function MasterSearch({
  search,
  sessionID,
  selectedAgentID,
  agentSelectionLocked,
  approvalSessions,
  onNavigate,
  onChooseAgent,
}: {
  search: (query: Search.Query) => Promise<Search.Result>;
  sessionID: string | null;
  selectedAgentID?: string;
  agentSelectionLocked: boolean;
  approvalSessions: ReadonlySet<string>;
  onNavigate: (href: string) => void;
  onChooseAgent: (id: string) => void;
}) {
  const t = useTranslations("Agent");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("all");
  const [settled, setSettled] = useState<{
    term: string;
    results: Search.Result | null;
    failed: string | null;
  } | null>(null);
  const request = useRef(0);
  const debouncedQuery = useDebouncedValue(query);
  const term = debouncedQuery.trim();
  const loading = settled?.term !== term;
  const results = settled?.results ?? null;
  const failed = settled?.term === term ? settled.failed : null;

  useEffect(() => {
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
  }, [term, search]);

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
        <Text size="sm" c="red" role="alert" title={failed}>
          {t("searchError")}
        </Text>
      ) : loading && !results ? (
        <Loader size="sm" aria-hidden />
      ) : (
        <Text size="sm" c="dimmed" role="status">
          {t("searchNoResults")}
        </Text>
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
                  className={classes["nav-item"]}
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
    <Stack gap="sm">
      <TextInput
        type="search"
        data-autofocus
        aria-label={t("search")}
        placeholder={t("searchPlaceholder")}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <Tabs
        value={tab}
        onChange={(value) => setTab((value ?? "all") as SearchTab)}
      >
        <Tabs.List className={classes["search-tabs"]}>
          <Tabs.Tab value="all">{t("searchAll")}</Tabs.Tab>
          <Tabs.Tab value="conversations">
            {t("searchConversationsTab")}
          </Tabs.Tab>
          <Tabs.Tab value="agents">{t("searchAgentsTab")}</Tabs.Tab>
          <Tabs.Tab value="files">{t("searchFilesTab")}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="all" pt="sm">
          {resultsView("all")}
        </Tabs.Panel>
        <Tabs.Panel value="conversations" pt="sm">
          {resultsView("conversations")}
        </Tabs.Panel>
        <Tabs.Panel value="agents" pt="sm">
          {resultsView("agents")}
        </Tabs.Panel>
        <Tabs.Panel value="files" pt="sm">
          {resultsView("files")}
        </Tabs.Panel>
      </Tabs>
    </Stack>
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
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed" px="xs">
        {title}
      </Text>
      <Stack gap={0}>{children}</Stack>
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
      className={classes["nav-item"]}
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
    <Stack gap={2}>
      <NavLink
        component="button"
        type="button"
        className={classes["nav-item"]}
        label={file.filename}
        description={`${file.agent} · ${formatBytes(file.sizeBytes)}`}
        noWrap
        disabled={state === "downloading"}
        leftSection={<IconFile size={18} aria-hidden />}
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
        <Text size="xs" c="red" role="alert">
          {t("artifactDownloadFailed")}
        </Text>
      )}
    </Stack>
  );
}
