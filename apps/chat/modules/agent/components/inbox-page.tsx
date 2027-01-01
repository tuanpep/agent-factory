"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  Stack,
  Text,
  Textarea,
  Title,
} from "@mantine/core";
import type { Inbox } from "@xone/contracts/inbox";
import { Connection } from "@xone/contracts/connection";
import { RunApproval } from "@xone/ui/components/run-approval";
import { RunQuestion } from "@xone/ui/components/run-question";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { client } from "@/modules/auth/client";
import { conversationHref } from "../lib/chat-location";
import { ConnectPrompt } from "./connect-prompt";

const POLL_MS = 2000;

export function InboxPage() {
  const t = useTranslations("Inbox");
  const format = useFormatter();
  const [waiting, setWaiting] = useState<Inbox.Info[] | null>(null);
  const [results, setResults] = useState<Inbox.Info[]>([]);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const shown = useRef<Inbox.Info[] | null>(null);
  const answering = useRef(false);

  const load = useCallback(async () => {
    const [page, recent] = await Promise.all([
      client.inbox.list({ limit: 100 }),
      client.inbox.list({ kind: "result", limit: 10 }),
    ]);
    const previous = shown.current;
    shown.current = page.items;
    setWaiting(page.items);
    setResults(recent.items);
    setFailed(false);
    if (!previous || answering.current) return;
    const gone = previous.filter(
      (item) =>
        item.sourceKind === "wait" &&
        !page.items.some((entry) => entry.id === item.id),
    );
    if (gone.length === 0) return;
    const closed = await Promise.all(
      gone.map((item) => client.wait.settled(item.sourceID)),
    );
    if (closed.some((wait) => wait?.status === "expired"))
      setNotice(t("expired"));
    else if (closed.some((wait) => wait && wait.status !== "pending"))
      setNotice(t("alreadyAnswered"));
  }, [t]);

  useEffect(() => {
    let current = true;
    const refresh = () => {
      void load().catch(() => {
        if (current) setFailed(true);
      });
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [load]);

  const groups = useMemo(() => groupItems(waiting ?? []), [waiting]);

  async function answered(item: Inbox.Info, send: () => Promise<unknown>) {
    setNotice(null);
    answering.current = true;
    try {
      await send();
      await client.inbox.read(item.id).catch(() => undefined);
      await load();
    } catch (cause) {
      const closed =
        item.sourceKind === "wait"
          ? await client.wait.settled(item.sourceID).catch(() => undefined)
          : undefined;
      if (closed) {
        setNotice(
          closed.status === "expired" ? t("expired") : t("alreadyAnswered"),
        );
        await load();
        return;
      }
      setNotice(t("answerFailed"));
      throw cause;
    } finally {
      answering.current = false;
    }
  }

  return (
    <Stack p="lg" gap="md" maw={960} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href="/">{t("back")}</Anchor>
      </Group>
      {failed ? <Alert color="red">{t("failed")}</Alert> : null}
      {notice ? (
        <Alert color="yellow" role="status">
          {notice}
        </Alert>
      ) : null}
      {!waiting && !failed ? <Loader aria-label={t("loading")} /> : null}
      {waiting && waiting.length === 0 ? <Text>{t("empty")}</Text> : null}
      {groups.map((group) => (
        <Stack key={group.key} gap="sm">
          {group.items.length > 1 ? (
            <Text size="sm" fw={600}>
              {t("group", {
                agent: group.items[0]?.agent ?? t("agent"),
                count: group.items.length,
              })}
            </Text>
          ) : null}
          {group.items.map((item) => (
            <InboxCard
              key={item.id}
              item={item}
              onAnswer={(send) => answered(item, send)}
            />
          ))}
        </Stack>
      ))}
      <Stack gap="xs">
        <Title order={2}>{t("results")}</Title>
        {results.length === 0 ? <Text c="dimmed">{t("noResults")}</Text> : null}
        {results.map((item) =>
          item.request ? (
            <Stack key={item.id} gap={4}>
              <Anchor href="/requests" size="sm">
                {t(`requestStates.${item.request.state}`, { name: item.request.name })}
              </Anchor>
              {item.request.note ? (
                <Text size="sm" c="dimmed">
                  {item.request.note}
                </Text>
              ) : null}
            </Stack>
          ) : item.access ? (
            <Stack key={item.id} gap={4}>
              <Text size="sm">
                {item.access.state === "approved"
                  ? t("accessApproved", { agent: item.access.agentName })
                  : t("accessDeclined", { agent: item.access.agentName })}
              </Text>
              {item.access.decisionNote ? (
                <Text size="sm" c="dimmed">
                  {item.access.decisionNote}
                </Text>
              ) : null}
            </Stack>
          ) : item.sourceKind === "personal_agent" ? (
            <Group key={item.id} justify="space-between">
              <Text size="sm">
                {t("expiring", {
                  agent: item.agent ?? t("agent"),
                  date: item.expiresAt
                    ? format.dateTime(new Date(item.expiresAt), {
                        dateStyle: "medium",
                      })
                    : "",
                })}
              </Text>
              <Anchor
                href={`/agents/${encodeURIComponent(item.agentID ?? "")}`}
              >
                {t("openAgent")}
              </Anchor>
            </Group>
          ) : (
            <Group key={item.id} justify="space-between">
              <Text size="sm">{item.agent ?? t("agent")}</Text>
              {item.sessionID ? (
                <Anchor href={`/${conversationHref(item.sessionID)}`}>
                  {t("openConversation")}
                </Anchor>
              ) : null}
            </Group>
          ),
        )}
      </Stack>
    </Stack>
  );
}

function InboxCard({
  item,
  onAnswer,
}: {
  item: Inbox.Info;
  onAnswer: (send: () => Promise<unknown>) => Promise<void>;
}) {
  const t = useTranslations("Inbox");
  const wait = item.wait;
  const left = timeLeft(item.expiresAt);
  const effect = effectOf(wait?.request);
  return (
    <Stack gap="xs">
      <Group gap="xs">
        {item.kind !== "spend" ? (
          <Text size="sm" fw={600}>
            {item.agent ?? t("agent")}
          </Text>
        ) : null}
        {item.kind === "spend" ? (
          <Badge variant="light" color="yellow">
            {t("spendBadge")}
          </Badge>
        ) : item.kind !== "access" ? (
          <Badge variant="light">
            {effect === "unsafe" ? t("changes") : t("reads")}
          </Badge>
        ) : null}
        {left ? <Text size="sm">{t("timeLeft", { time: left })}</Text> : null}
        {item.sessionID ? (
          <Anchor size="sm" href={`/${conversationHref(item.sessionID)}`}>
            {t("openConversation")}
          </Anchor>
        ) : null}
      </Group>
      {item.kind === "approval" && wait ? (
        <RunApproval
          tool={wait.tool}
          agentName={item.agent ?? t("agent")}
          resources={resourcesOf(wait.request)}
          arguments={argumentsOf(wait.request)}
          simple
          onReply={(reply, message, remember, edit) =>
            onAnswer(() =>
              client.permission.reply(wait.id, reply, message, remember, edit),
            )
          }
          load={() => client.wait.settled(wait.id)}
        />
      ) : null}
      {item.kind === "question" && wait ? (
        <RunQuestion
          agentName={item.agent ?? t("agent")}
          question={String(wait.request.question ?? wait.tool)}
          choices={
            Array.isArray(wait.request.choices)
              ? wait.request.choices.filter(
                  (choice): choice is string => typeof choice === "string",
                )
              : undefined
          }
          onAnswer={(answer) =>
            onAnswer(() =>
              item.runID
                ? client.run.input(item.runID, {
                    requestID: wait.id,
                    answer,
                  })
                : Promise.reject(new Error(t("answerFailed"))),
            )
          }
          load={() => client.wait.settled(wait.id)}
        />
      ) : null}
      {item.kind === "connection" && wait ? (
        <ConnectionCard
          waitID={wait.id}
          request={wait.request}
          onReject={() =>
            onAnswer(() => client.wait.reply(wait.id, { action: "rejected" }))
          }
        />
      ) : null}
      {item.spend ? <SpendWarning spend={item.spend} /> : null}
      {item.kind === "access" && item.access ? (
        <AccessDecision item={item} onAnswer={onAnswer} />
      ) : null}
      {item.kind !== "approval" &&
      item.kind !== "question" &&
      item.kind !== "connection" &&
      item.kind !== "access" &&
      item.kind !== "spend" ? (
        <Text size="sm">{wait?.tool ?? item.kind}</Text>
      ) : null}
    </Stack>
  );
}

function SpendWarning({ spend }: { spend: NonNullable<Inbox.Info["spend"]> }) {
  const t = useTranslations("Inbox");
  const format = useFormatter();
  const money = (value: number) =>
    format.number(value, { style: "currency", currency: "USD" });
  const name = spend.name ?? "";
  const who = {
    company: t("spendCompany"),
    team: t("spendTeam", { name }),
    user: t("spendUser", { name }),
    agent: t("spendAgent", { name }),
  }[spend.scope];
  return (
    <Text size="sm">
      {t(spend.window === "day" ? "spendDay" : "spendMonth", {
        who,
        spent: money(spend.spent),
        limit: money(spend.limit),
      })}
    </Text>
  );
}

function AccessDecision({
  item,
  onAnswer,
}: {
  item: Inbox.Info;
  onAnswer: (send: () => Promise<unknown>) => Promise<void>;
}) {
  const t = useTranslations("Inbox");
  const [note, setNote] = useState("");
  const access = item.access;
  if (!access) return null;
  return (
    <Stack gap="xs">
      <Text size="sm">
        {t("accessAsk", {
          name: access.requesterName,
          agent: access.agentName,
        })}
      </Text>
      <Text size="sm">{access.reason}</Text>
      <Textarea
        label={t("accessNote")}
        value={note}
        onChange={(event) => setNote(event.currentTarget.value)}
        maxLength={500}
        minRows={2}
        autosize
      />
      <Group>
        <Button
          size="xs"
          onClick={() =>
            void onAnswer(() =>
              client.approval.approve(
                access.id,
                note.trim() ? { note: note.trim() } : {},
              ),
            )
          }
        >
          {t("accessApprove")}
        </Button>
        <Button
          size="xs"
          variant="default"
          onClick={() =>
            void onAnswer(() =>
              client.approval.reject(
                access.id,
                note.trim() ? { note: note.trim() } : {},
              ),
            )
          }
        >
          {t("accessDecline")}
        </Button>
      </Group>
    </Stack>
  );
}

function ConnectionCard({
  request,
  onReject,
}: {
  waitID: string;
  request: Record<string, unknown>;
  onReject: () => Promise<void>;
}) {
  const parsed = Connection.Request.safeParse(request);
  const t = useTranslations("Inbox");
  if (!parsed.success) return <Text size="sm">{t("connection")}</Text>;
  return (
    <Stack gap="xs">
      <ConnectPrompt request={parsed.data} />
      <Button size="xs" variant="default" onClick={() => void onReject()}>
        {t("rejectConnection")}
      </Button>
    </Stack>
  );
}

function groupItems(items: Inbox.Info[]) {
  const groups: { key: string; items: Inbox.Info[] }[] = [];
  for (const item of items) {
    const key = `${item.runID ?? item.id}:${item.kind}:${item.wait?.tool ?? ""}`;
    const found = groups.find((group) => group.key === key);
    if (found) found.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return groups;
}

function resourcesOf(request: Record<string, unknown>) {
  return Array.isArray(request.resources)
    ? request.resources.filter(
        (item): item is string => typeof item === "string",
      )
    : [];
}

function argumentsOf(request: Record<string, unknown>) {
  return typeof request.arguments === "string" ? request.arguments : "{}";
}

function effectOf(request: Record<string, unknown> | undefined) {
  return request?.effect === "unsafe" ? "unsafe" : "read";
}

function timeLeft(expiresAt: string | undefined) {
  if (!expiresAt) return "";
  const ms = Date.parse(expiresAt) - Date.now();
  if (ms <= 0) return "";
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes >= 120 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
}
