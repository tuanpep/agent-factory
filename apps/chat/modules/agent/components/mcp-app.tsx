"use client";

import {
  Button,
  Paper,
  Stack,
  Text,
  useComputedColorScheme,
} from "@mantine/core";
import type { Event } from "@xone/contracts/event";
import { McpApp } from "@xone/contracts/mcp-app";
import { RunApproval } from "@xone/ui/components/run-approval";
import { useLocale, useTranslations } from "next-intl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { client } from "@/modules/auth/client";
import type { RunView } from "../lib/run-state";
import { ConnectPrompt } from "./connect-prompt";

type Live = { live: readonly string[]; claim: (key: string) => void };

const LiveFrames = createContext<Live | null>(null);

/** At most a few apps of a conversation run at once: a newer one, or one the person opens, closes the oldest. */
export function McpAppFrames({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<readonly string[]>([]);
  const claim = useCallback(
    (key: string) =>
      setLive((current) =>
        current.includes(key)
          ? current
          : [...current, key].slice(-McpApp.MAX_LIVE_FRAMES),
      ),
    [],
  );
  return <LiveFrames value={{ live, claim }}>{children}</LiveFrames>;
}

/** The apps of a run's finished calls. The text result is already part of the answer, with or without them. */
export function RunMcpApps({ run }: { run: RunView }) {
  return run.trace.flatMap((item) =>
    item.kind === "tool" && item.app
      ? [
          <McpAppCall
            key={`${run.runID}:${item.step}:${item.callID}`}
            runID={run.runID}
            callID={item.callID}
          />,
        ]
      : [],
  );
}

function McpAppCall({ runID, callID }: { runID: string; callID: string }) {
  const t = useTranslations("McpApp");
  const frames = useContext(LiveFrames);
  const [view, setView] = useState<McpApp.View | null>(null);
  const key = `${runID}:${callID}`;
  const claim = frames?.claim;

  // Asked each time the turn is shown: an admin who turned apps off has it answer nothing.
  useEffect(() => {
    let current = true;
    client.run.appView(runID, callID).then(
      (found) => {
        if (!current) return;
        setView(found);
        claim?.(key);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [runID, callID, key, claim]);

  if (!view) return null;
  if (frames && !frames.live.includes(key))
    return (
      <Button
        variant="default"
        size="xs"
        w="fit-content"
        onClick={() => frames.claim(key)}
      >
        {t("show", { toolbox: view.toolboxName })}
      </Button>
    );
  return <McpAppFrame runID={runID} callID={callID} view={view} />;
}

type Asking = {
  permission?: Event.Of<"permission.asked">["request"];
  connection?: Event.Of<"connection.required">["request"];
};

/**
 * One app in its two frames, with the approvals of its calls outside them. The app is hostile input: it gets the
 * recorded result and nothing of this page, and what it asks for runs on the server under the person's approvals.
 */
export function McpAppFrame({
  runID,
  callID,
  view,
}: {
  runID: string;
  callID: string;
  view: McpApp.View;
}) {
  const t = useTranslations("McpApp");
  const locale = useLocale();
  const theme = useComputedColorScheme("light");
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const [removed, setRemoved] = useState(false);
  const [asking, setAsking] = useState<Asking>({});

  useEffect(() => {
    if (removed) return;
    const leaving = new AbortController();

    /** Starts the run of one call and follows it to its screened result. */
    async function call(input: McpApp.CallInput) {
      const run = await client.run.appCall(runID, callID, input);
      let result: McpApp.View["result"] | undefined;
      await client.run.events(run.id, {
        signal: leaving.signal,
        onEvent: (event) => {
          if (event.type === "permission.asked")
            setAsking({ permission: event.request });
          if (event.type === "connection.required")
            setAsking({ connection: event.request });
          if (
            event.type === "permission.replied" ||
            event.type === "connection.resolved" ||
            event.type === "run.finished"
          )
            setAsking({});
          if (event.type === "tool.finished")
            result = {
              content: [{ type: "text", text: event.output }],
              ...(event.structuredContent === undefined
                ? {}
                : { structuredContent: event.structuredContent }),
              isError: event.isError,
            };
        },
      });
      if (!result) throw new Error("The call was not run");
      return result;
    }

    const bridge = McpApp.bridge({
      view,
      context: {
        theme,
        locale,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        platform: "web",
      },
      // Only ever to the apps origin: a frame that went elsewhere hears nothing.
      post: (message) =>
        frame.current?.contentWindow?.postMessage(message, view.origin),
      call,
      resize: setHeight,
      remove: () => setRemoved(true),
    });
    const receive = (event: MessageEvent) => {
      if (McpApp.accepts(event, frame.current?.contentWindow, view.origin))
        void bridge.receive(event.data);
    };
    window.addEventListener("message", receive);
    // Loaded only once somebody listens, so its first message is not lost.
    if (frame.current) frame.current.src = view.frameURL;
    return () => {
      leaving.abort();
      window.removeEventListener("message", receive);
    };
  }, [runID, callID, view, theme, locale, removed]);

  const request = asking.permission;
  return (
    <Stack gap="xs">
      <Text size="xs" c="dimmed">
        {t("caption", { toolbox: view.toolboxName })}
      </Text>
      {removed ? (
        <Text size="sm">{t("removed")}</Text>
      ) : (
        <Paper withBorder style={{ overflow: "hidden" }}>
          <iframe
            ref={frame}
            title={t("title", { toolbox: view.toolboxName })}
            sandbox={McpApp.PROXY_SANDBOX}
            referrerPolicy="no-referrer"
            allow=""
            width="100%"
            height={height}
            style={{ display: "block", border: 0 }}
          />
        </Paper>
      )}
      {request && (
        <RunApproval
          key={request.id}
          tool={request.tool}
          agentName={view.toolboxName}
          resources={request.resources}
          arguments={request.arguments}
          fromApp={view.toolboxName}
          onReply={(reply, message) =>
            client.permission.reply(request.id, reply, message)
          }
        />
      )}
      {asking.connection && <ConnectPrompt request={asking.connection} />}
    </Stack>
  );
}
