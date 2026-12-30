"use client";

import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import { FollowUp } from "@xone/contracts/follow-up";
import { Inputs } from "@xone/contracts/inputs";
import type { Permission } from "@xone/contracts/permission";
import type { Run } from "@xone/contracts/run";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage } from "@/app/_lib/errors";
import { useRunEvents } from "@/app/_lib/use-run-events";

export type SessionFile = {
  key: string;
  name: string;
  status: "uploading" | "done" | "failed";
  /** Set once uploaded. */
  id?: string;
  /** Kept while the upload can be tried again. */
  file?: File;
  error?: string;
};

/** What is kept in the tab, so a reload finds the same session, revision and files. */
type Stored = {
  sessionID: string;
  revision: number;
  files: { key: string; name: string; id: string }[];
};

export type DraftSession = ReturnType<typeof useDraftSession>;

/**
 * A test conversation bound to one saved draft revision. Every run it starts names that revision, so a save made
 * elsewhere is refused by the server instead of being tested without the builder seeing it. Nothing here starts,
 * answers or sends on its own.
 */
export function useDraftSession({
  agentID,
  revision,
  dirty,
}: {
  agentID: string | undefined;
  /** The saved revision the editor shows. */
  revision: number | undefined;
  /** The editor holds edits that are not saved. */
  dirty: boolean;
}) {
  const t = useTranslations("Agents.test");
  const [bound, setBound] = useState<{ sessionID: string; revision: number }>();
  const [runs, setRuns] = useState<Run.Info[]>([]);
  const [files, setFiles] = useState<SessionFile[]>([]);
  const [task, setTask] = useState("");
  const [inputs, setInputs] = useState<Record<string, unknown>>({});
  const [saved, setSaved] = useState<AgentSpec.Draft>();
  const [savedFailed, setSavedFailed] = useState(false);
  const [refused, setRefused] = useState<number>();
  const [queued, setQueued] = useState<{ runID: string; text: string }[]>([]);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState<string>();
  const [error, setError] = useState<string>();
  const [restoring, setRestoring] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const creating = useRef<Promise<string>>(undefined);
  /** Moves on with every fresh session, so late answers about the old one are dropped. */
  const generation = useRef(0);
  const busy = useRef(false);
  const storageKey = agentID && `xone-studio-draft-session:${agentID}`;

  const latest = runs.at(-1);
  const stream = useRunEvents(latest?.id, latest?.status === "running");
  const view = latest && RunTimeline.fold(latest, stream.events);
  const running = view?.status === "running";

  const sessionRevision = bound?.revision ?? revision;
  // The newest revision this page knows to be saved.
  const newest = Math.max(saved?.revision ?? 0, refused ?? 0, revision ?? 0);
  /** Another tab or person saved since the editor loaded. */
  const editorBehind = revision !== undefined && newest > revision;
  const sessionBehind = !!bound && bound.revision !== revision;
  const current =
    saved && saved.revision === sessionRevision ? saved : undefined;
  const schema = current?.spec.io?.input?.schema;
  const fields = Inputs.formFields(schema);
  const hasForm = schema !== undefined;

  const attached = files.filter((file) => file.status === "done");
  const unsettled = files.some((file) => file.status !== "done");
  const route = FollowUp.route({
    running,
    files: files.length,
    inputs: Object.values(inputs).some((value) => value !== undefined),
  });
  const text = task.trim();

  const canSend =
    !sending &&
    !restoring &&
    !restoreFailed &&
    (running
      ? route === "queue" && text !== ""
      : !dirty &&
        !editorBehind &&
        !sessionBehind &&
        // The input form belongs to the revision, so wait until it is read.
        current !== undefined &&
        !unsettled &&
        Inputs.missingRequired(fields, inputs).length === 0 &&
        (text !== "" || attached.length > 0 || hasForm));

  useEffect(() => {
    if (!storageKey) return;
    const stored = read(storageKey);
    if (!stored) return;
    const version = generation.current;
    void (async () => {
      setRestoring(true);
      setRestoreFailed(false);
      setBound({ sessionID: stored.sessionID, revision: stored.revision });
      await client.session.get(stored.sessionID).then(
        (found) => {
          if (generation.current !== version) return;
          setRuns(found.runs);
          // Only files no run has taken yet are stored: a start clears them.
          setFiles(
            stored.files.map((file) => ({ ...file, status: "done" as const })),
          );
        },
        (cause: unknown) => {
          if (generation.current !== version) return;
          // A session that no longer exists is forgotten; anything else can be tried again.
          if (cause instanceof Client.Error && cause.status === 404) {
            write(storageKey, undefined);
            setBound(undefined);
          } else {
            setRestoreFailed(true);
            setError(errorMessage(cause));
          }
        },
      );
      if (generation.current === version) setRestoring(false);
    })();
  }, [storageKey, restoreAttempt]);

  useEffect(() => {
    if (!storageKey || !bound || restoring || restoreFailed) return;
    write(storageKey, {
      ...bound,
      files: files.flatMap((file) =>
        file.id ? [{ key: file.key, name: file.name, id: file.id }] : [],
      ),
    });
  }, [storageKey, bound, files, restoring, restoreFailed]);

  /** Reads what is saved now. It never changes what the editor or the session point at. */
  const checkRevision = useCallback(async () => {
    if (!agentID) return;
    await client.agent.draft(agentID).then(
      (draft) => {
        setSaved(draft);
        setSavedFailed(false);
      },
      () => setSavedFailed(true),
    );
  }, [agentID]);

  const refresh = useCallback(async () => {
    const version = generation.current;
    if (!bound) return;
    await client.session.get(bound.sessionID).then(
      (found) => {
        if (generation.current === version) setRuns(found.runs);
      },
      (cause: unknown) => setError(errorMessage(cause)),
    );
  }, [bound]);

  // A handoff adds a run to the session, which only the session lists.
  const ended = !!latest && !running;
  useEffect(() => {
    if (ended) queueMicrotask(() => void refresh());
  }, [ended, refresh]);

  function ensureSession() {
    if (bound) return Promise.resolve(bound.sessionID);
    if (creating.current) return creating.current;
    const version = generation.current;
    const target = revision!;
    creating.current = client.session
      .create({ agentID, title: t("sessionTitle", { revision: target }) })
      .then((session) => {
        if (generation.current !== version) throw new Error(t("replaced"));
        setBound({ sessionID: session.id, revision: target });
        return session.id;
      })
      .finally(() => {
        if (generation.current === version) creating.current = undefined;
      });
    return creating.current;
  }

  async function upload(key: string, file: File) {
    const version = generation.current;
    const settle = (patch: Partial<SessionFile>) => {
      if (generation.current !== version) return;
      setFiles((all) =>
        all.map((item) => (item.key === key ? { ...item, ...patch } : item)),
      );
    };
    settle({ status: "uploading", error: undefined });
    await ensureSession()
      .then((sessionID) => client.session.upload(sessionID, file, file.name))
      .then(
        (info) => settle({ status: "done", id: info.id, file: undefined }),
        (cause: unknown) =>
          settle({ status: "failed", error: errorMessage(cause) }),
      );
  }

  function addFiles(added: FileList | File[] | null) {
    if (!added || revision === undefined || running) return;
    const next = Array.from(added).map((file) => ({
      key: crypto.randomUUID(),
      name: file.name,
      status: "uploading" as const,
      file,
    }));
    setFiles((all) => [...all, ...next]);
    next.forEach((item) => void upload(item.key, item.file));
  }

  function retryUpload(key: string) {
    const item = files.find((file) => file.key === key);
    if (item?.file && item.status === "failed") void upload(key, item.file);
  }

  function removeFile(key: string) {
    setFiles((all) => all.filter((file) => file.key !== key));
  }

  /** A refusal that will not change by trying again. Anything else may or may not have been accepted. */
  function refusedByServer(cause: unknown) {
    return (
      cause instanceof Client.Error &&
      cause.status < 500 &&
      cause.status !== 408
    );
  }

  async function send() {
    if (!canSend || busy.current) return;
    busy.current = true;
    setSending(true);
    setError(undefined);
    const version = generation.current;
    const live = () => generation.current === version;
    try {
      if (running && latest) {
        await client.run.input(latest.id, { message: text });
        if (!live()) return;
        setQueued((all) => [...all, { runID: latest.id, text }]);
        setTask("");
        return;
      }
      const sessionID = await ensureSession();
      const message = hasForm
        ? text
        : text || attached.map((file) => file.name).join(", ");
      const info = await client.run.create({
        ...(message ? { task: message } : {}),
        ...(hasForm ? { inputs: Inputs.collect(fields, inputs) } : {}),
        ...(attached.length
          ? { attachments: attached.map((file) => file.id!) }
          : {}),
        sessionID,
        agentID,
        draft: true,
        expectedDraftRevision: sessionRevision,
      });
      if (!live()) return;
      setRuns((all) => [...all.filter((run) => run.id !== info.id), info]);
      setTask("");
      setInputs({});
      setFiles([]);
    } catch (cause) {
      if (!live()) return;
      const stale = conflictOf(cause)?.fields.some(
        (field) => field.path[0] === "expectedDraftRevision",
      );
      // The draft changed: the builder decides whether to reload and test again.
      if (stale) {
        setRefused((sessionRevision ?? 0) + 1);
        await checkRevision();
        return;
      }
      await refresh();
      setError(
        !refusedByServer(cause)
          ? t("uncertain")
          : running
            ? t("notQueued", { reason: errorMessage(cause) })
            : errorMessage(cause),
      );
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  async function cancel() {
    if (!latest || stopping === latest.id) return;
    setStopping(latest.id);
    setError(undefined);
    await client.run.cancel(latest.id).catch(async (cause: unknown) => {
      setStopping(undefined);
      await refresh();
      setError(errorMessage(cause));
    });
  }

  /** Starts over at the revision the editor shows. Typed text stays; files and runs belong to the old session. */
  function reset() {
    if (running) return;
    generation.current++;
    creating.current = undefined;
    if (storageKey) write(storageKey, undefined);
    setBound(undefined);
    setRuns([]);
    setFiles([]);
    setInputs({});
    setQueued([]);
    setRefused(undefined);
    setError(undefined);
    setStopping(undefined);
    setRestoring(false);
    setRestoreFailed(false);
  }

  // A refused answer means someone or something else got there first: read where the run stands now.
  const settle = (requestID: string, request: Promise<unknown>) =>
    request.then(
      () => undefined,
      async (cause: unknown) => {
        await refresh();
        // A stream that is still open brings the rest itself, and restarting it would drop the reason shown.
        if (stream.error !== undefined) stream.retry();
        // The stored decision takes the place of the controls, when the request is closed.
        const settled = await client.wait.settled(requestID);
        if (settled) return settled;
        throw cause;
      },
    );

  return {
    revision: sessionRevision,
    /** The saved revision the editor shows, which a session bound earlier may trail. */
    editorRevision: revision,
    newest,
    editorBehind,
    sessionBehind,
    dirty,
    started: !!bound,
    runs,
    latest,
    sessionID: bound?.sessionID,
    /** The task list the latest run last reported. */
    tasks: view?.tasks,
    events: stream.events,
    reconnecting: stream.reconnecting,
    streamError: stream.error,
    retryStream: stream.retry,
    running,
    queued,
    files,
    addFiles,
    retryUpload,
    removeFile,
    accept: current?.spec.io?.input?.files?.accept,
    task,
    setTask,
    fields,
    hasForm,
    inputs,
    setInputs,
    route,
    canSend,
    sending,
    send,
    stopping: !!latest && stopping === latest.id,
    cancel,
    reset,
    restoring,
    restoreFailed,
    retryRestore: () => {
      setError(undefined);
      setRestoreAttempt((value) => value + 1);
    },
    error,
    checkRevision,
    /** The saved draft is not read yet and could not be, so there is no input form to start from. */
    savedUnread: savedFailed && !current,
    reply: (
      requestID: string,
      reply: Permission.Reply,
      message?: string,
      remember?: boolean,
      edit?: Permission.Edit,
    ) =>
      settle(
        requestID,
        client.permission.reply(requestID, reply, message, remember, edit),
      ),
    answer: (runID: string, requestID: string, answer: string) =>
      settle(requestID, client.run.input(runID, { requestID, answer })),
  };
}

function read(key: string) {
  try {
    const value = sessionStorage.getItem(key);
    return value ? (JSON.parse(value) as Stored) : undefined;
  } catch {
    return undefined;
  }
}

function write(key: string, value: Stored | undefined) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // Without storage a reload starts a fresh session; nothing is sent again.
  }
}
