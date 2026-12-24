import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { errorMessage } from "./format";
import { SendUncertainError, type useAgentRuns } from "./use-agent-runs";
import { conversationHref } from "./chat-location";

type SendIssue =
  | { kind: "rejected"; message: string }
  | { kind: "uncertain"; checked: boolean };

export function useChatDraft({
  key,
  sessionID,
  agent,
  busy,
  state,
  navigate,
}: {
  key: string;
  sessionID: string | null;
  agent: ReturnType<typeof useAgentRuns>["agents"][number] | undefined;
  busy: boolean;
  state: ReturnType<typeof useAgentRuns>;
  navigate: (href: string) => void;
}) {
  const t = useTranslations("Agent");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<Record<string, File[]>>({});
  const [inputs, setInputsState] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [issues, setIssues] = useState<Record<string, SendIssue | null>>({});
  const [checkFailedKey, setCheckFailedKey] = useState<string | null>(null);
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const sending = useRef(false);
  const navigationVersion = useRef(0);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const currentIssue = issues[key];

  useEffect(() => {
    function advanceNavigation() {
      navigationVersion.current++;
    }
    window.addEventListener("popstate", advanceNavigation);
    return () => window.removeEventListener("popstate", advanceNavigation);
  }, []);

  useEffect(() => {
    let canceled = false;
    queueMicrotask(() => {
      if (canceled) return;
      const pending = readDispatch(key);
      if (pending) {
        setIssues((current) =>
          key in current
            ? current
            : { ...current, [key]: { kind: "uncertain", checked: false } },
        );
        setDrafts((current) =>
          key in current ? current : { ...current, [key]: pending },
        );
      }
      setRestoredKey(key);
    });
    return () => {
      canceled = true;
    };
  }, [key]);

  function setDraft(value: string) {
    setDrafts((current) => ({ ...current, [key]: value }));
    if (currentIssue?.kind === "rejected") recordIssue(key, null);
  }

  function setCurrentAttachments(files: File[]) {
    setAttachments((current) => ({ ...current, [key]: files }));
    if (currentIssue?.kind === "rejected") recordIssue(key, null);
  }

  function setInputs(values: Record<string, unknown>) {
    setInputsState((current) => ({ ...current, [key]: values }));
    if (currentIssue?.kind === "rejected") recordIssue(key, null);
  }

  function recordIssue(id: string, next: SendIssue | null) {
    setIssues((current) => ({ ...current, [id]: next }));
  }

  async function send(
    task: string,
    files: File[] = [],
    values?: Record<string, unknown>,
  ) {
    if (
      sending.current ||
      busy ||
      restoredKey !== key ||
      currentIssue?.kind === "uncertain" ||
      state.conversationLoading ||
      state.conversationError ||
      (!sessionID && !agent)
    )
      return;
    sending.current = true;
    writeDispatch(key, drafts[key] ?? task);
    setSendingKey(key);
    recordIssue(key, null);
    const startedAt = window.location.href;
    const version = navigationVersion.current;
    const originalDraft = drafts[key];
    let target = key;
    try {
      await state.start(
        task,
        agent?.id ?? null,
        (id) => {
          target = id;
          writeDispatch(id, originalDraft ?? task);
          writeDispatch(key, null);
          recordIssue(id, null);
          setSendingKey(id);
          setDrafts((current) => ({
            ...current,
            [id]: current[key],
            [key]: "",
          }));
          setAttachments((current) => ({
            ...current,
            [id]: current[key] ?? [],
            [key]: [],
          }));
          setInputsState((current) => ({
            ...current,
            [id]: current[key] ?? {},
            [key]: {},
          }));
          if (
            window.location.href === startedAt &&
            navigationVersion.current === version
          ) {
            navigate(conversationHref(id));
          }
        },
        files,
        values,
      );
      writeDispatch(target, null);
      setDrafts((current) =>
        current[target] === originalDraft
          ? { ...current, [target]: "" }
          : current,
      );
      setAttachments((current) => ({ ...current, [target]: [] }));
      setInputsState((current) => ({ ...current, [target]: {} }));
    } catch (cause) {
      if (!(cause instanceof SendUncertainError)) writeDispatch(target, null);
      recordIssue(
        target,
        cause instanceof SendUncertainError
          ? {
              kind: "uncertain",
              checked: false,
            }
          : { kind: "rejected", message: errorMessage(cause) },
      );
    } finally {
      sending.current = false;
      setSendingKey(null);
    }
  }

  async function checkSend() {
    if (currentIssue?.kind !== "uncertain" || checkingKey !== null) return;
    setCheckingKey(key);
    setCheckFailedKey(null);
    try {
      if (!sessionID) {
        await state.refreshSessions();
      } else {
        const found = await state.reloadConversation();
        if (!found) {
          setCheckFailedKey(key);
          return;
        }
      }
      recordIssue(key, { kind: "uncertain", checked: true });
    } catch {
      setCheckFailedKey(key);
    } finally {
      setCheckingKey(null);
    }
  }

  return {
    draft: drafts[key] ?? "",
    attachments: attachments[key] ?? [],
    setAttachments: setCurrentAttachments,
    inputs: inputs[key] ?? {},
    setInputs,
    currentIssue,
    checkError: checkFailedKey === key ? t("checkSendFailed") : null,
    checking: checkingKey === key,
    sendingKey,
    setDraft,
    send,
    checkSend,
    restoring: restoredKey !== key,
    noteNavigation: () => {
      navigationVersion.current++;
    },
    enableSend: () => {
      writeDispatch(key, null);
      recordIssue(key, null);
    },
  };
}

// Keep the submitted draft in this tab until delivery is acknowledged or reviewed.
function readDispatch(key: string) {
  try {
    return sessionStorage.getItem(`xone-chat-dispatch:${key}`);
  } catch {
    return null;
  }
}

function writeDispatch(key: string, pending: string | null) {
  try {
    const item = `xone-chat-dispatch:${key}`;
    if (pending !== null) sessionStorage.setItem(item, pending);
    else sessionStorage.removeItem(item);
  } catch {
    // The in-memory guard still applies where the browser disallows storage.
  }
}
