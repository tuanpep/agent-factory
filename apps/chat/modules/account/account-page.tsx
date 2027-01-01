"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "../auth/client";
import { SuggestionsSetting } from "../suggestions/suggestions";

export function AccountPage() {
  const t = useTranslations("Account");
  const format = useFormatter();
  const [sessions, setSessions] = useState<Auth.Session[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    client.auth.sessions().then(
      (items) => {
        if (!live) return;
        setSessions(items);
        setLoading(false);
      },
      () => {
        if (!live) return;
        setFailed(true);
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  function retry() {
    setLoading(true);
    setFailed(false);
    setAttempt((value) => value + 1);
  }

  function when(value: string) {
    return format.dateTime(new Date(value), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  async function revoke(session: Auth.Session) {
    setRevoking(session.id);
    setActionFailed(false);
    try {
      await client.auth.revokeSession(session.id);
      if (session.current) {
        window.location.replace("/login");
        return;
      }
      setSessions(
        (items) =>
          items?.filter((item) => item.id !== session.id) ?? items ?? null,
      );
    } catch {
      setActionFailed(true);
    } finally {
      setRevoking(null);
    }
  }

  async function revokeOthers() {
    setRevokingOthers(true);
    setActionFailed(false);
    try {
      await client.auth.revokeOtherSessions();
      setSessions(
        (items) => items?.filter((item) => item.current) ?? items ?? null,
      );
    } catch {
      setActionFailed(true);
    } finally {
      setRevokingOthers(false);
    }
  }

  const ordered = sessions
    ? [...sessions].sort((a, b) => Number(b.current) - Number(a.current))
    : [];
  const hasOthers = ordered.some((session) => !session.current);

  return (
    <Stack maw={640} mx="auto" w="100%" py="xl" px="md">
      <Group justify="space-between" align="center">
        <Title order={1} size="h3">
          {t("title")}
        </Title>
        <Anchor href="/" size="sm">
          {t("back")}
        </Anchor>
      </Group>
      <SuggestionsSetting />
      <Group justify="space-between" align="center">
        <Title order={2} size="h4">
          {t("sessions")}
        </Title>
        {!loading && !failed && hasOthers && (
          <Button
            variant="default"
            size="xs"
            loading={revokingOthers}
            onClick={() => void revokeOthers()}
          >
            {t("revokeOthers")}
          </Button>
        )}
      </Group>
      {actionFailed && <Alert color="red">{t("error")}</Alert>}
      {loading ? (
        <Center py="xl">
          <Loader aria-label={t("loading")} />
        </Center>
      ) : failed ? (
        <Alert color="red">
          <Stack gap="sm" align="flex-start">
            <Text size="sm">{t("error")}</Text>
            <Button variant="default" size="xs" onClick={retry}>
              {t("retry")}
            </Button>
          </Stack>
        </Alert>
      ) : ordered.length === 0 ? (
        <Text c="dimmed" size="sm">
          {t("empty")}
        </Text>
      ) : (
        <Stack gap="sm">
          {ordered.map((session) => (
            <Card key={session.id} withBorder padding="md">
              <Stack gap="xs">
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Stack gap={4} miw={0}>
                    <Group gap="xs">
                      <Text
                        fw={600}
                        size="sm"
                        style={{ wordBreak: "break-word" }}
                      >
                        {session.userAgent ?? t("unknownDevice")}
                      </Text>
                      {session.current && (
                        <Badge size="xs" variant="light">
                          {t("current")}
                        </Badge>
                      )}
                    </Group>
                    {session.ip && (
                      <Text size="xs" c="dimmed">
                        {t("ip", { ip: session.ip })}
                      </Text>
                    )}
                  </Stack>
                  <Button
                    variant="subtle"
                    color="red"
                    size="xs"
                    loading={revoking === session.id}
                    onClick={() => void revoke(session)}
                  >
                    {t("revoke")}
                  </Button>
                </Group>
                <Group gap="sm" wrap="wrap">
                  <Text
                    size="xs"
                    c="dimmed"
                    component="time"
                    dateTime={session.createdAt}
                  >
                    {t("created", { date: when(session.createdAt) })}
                  </Text>
                  <Text
                    size="xs"
                    c="dimmed"
                    component="time"
                    dateTime={session.lastSeenAt}
                  >
                    {t("lastSeen", { date: when(session.lastSeenAt) })}
                  </Text>
                  <Text
                    size="xs"
                    c="dimmed"
                    component="time"
                    dateTime={session.expiresAt}
                  >
                    {t("expires", { date: when(session.expiresAt) })}
                  </Text>
                </Group>
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
