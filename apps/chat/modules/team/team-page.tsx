"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  NativeSelect,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import type { TeamView } from "@xone/contracts/team-view";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { client } from "@/modules/auth/client";

/** The agents that serve a team, as its lead may see them: counts and exceptions, never a conversation. */
export function TeamPage() {
  const t = useTranslations("Team");
  const format = useFormatter();
  const [teams, setTeams] = useState<TeamView.Team[] | null>(null);
  const [teamID, setTeamID] = useState("");
  const [month, setMonth] = useState(() => months()[0]!);
  const [view, setView] = useState<TeamView.Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void client.teamView
      .led()
      .then((found) => {
        setTeams(found.teams);
        setTeamID(found.teams[0]?.id ?? "");
      })
      .catch(() => setFailed(true));
  }, []);

  const load = useCallback(
    () =>
      client.teamView.get(teamID, { month }).then((found) => {
        setView(found);
        setFailed(false);
      }),
    [teamID, month],
  );

  useEffect(() => {
    if (teamID) void load().catch(() => setFailed(true));
  }, [teamID, load]);

  const monthName = (value: string) =>
    format.dateTime(new Date(`${value}-01T00:00:00Z`), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  const percent = (value: number | null) =>
    value === null ? "–" : format.number(value, { style: "percent" });
  const measures: [string, (value: TeamView.Measures) => string][] = [
    [t("runs"), (value) => format.number(value.runs)],
    [t("completed"), (value) => percent(value.completed)],
    [t("people"), (value) => format.number(value.people)],
    [t("toolErrors"), (value) => percent(value.toolErrors)],
    [
      t("averageTime"),
      (value) =>
        value.averageSeconds === null
          ? "–"
          : t("seconds", { count: Math.round(value.averageSeconds) }),
    ],
  ];

  return (
    <Stack p="lg" gap="md" maw={1200} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href="/">{t("back")}</Anchor>
      </Group>
      {failed ? <Alert color="red">{t("failed")}</Alert> : null}
      {teams?.length === 0 ? <Text>{t("notLead")}</Text> : null}
      {teamID ? (
        <Group>
          <NativeSelect
            label={t("team")}
            value={teamID}
            onChange={(event) => {
              setView(null);
              setTeamID(event.currentTarget.value);
            }}
            data={(teams ?? []).map((team) => ({
              value: team.id,
              label: team.name,
            }))}
          />
          <NativeSelect
            label={t("month")}
            value={month}
            onChange={(event) => {
              setView(null);
              setMonth(event.currentTarget.value);
            }}
            data={months().map((value) => ({
              value,
              label: monthName(value),
            }))}
          />
        </Group>
      ) : null}
      {!failed && (teams === null || (teamID && !view)) ? (
        <Loader aria-label={t("loading")} />
      ) : null}
      {view ? (
        <>
          <Title order={2}>{t("exceptions")}</Title>
          {view.exceptions.length === 0 ? (
            <Text c="dimmed">{t("noExceptions")}</Text>
          ) : null}
          {view.exceptions.map((item) => (
            <Group
              key={`${item.kind}:${item.agentID ?? "team"}:${item.name}`}
              gap="xs"
            >
              <Badge variant="light" color="yellow">
                {t(`kind.${item.kind}`)}
              </Badge>
              <Text size="sm" fw={600}>
                {item.name}
              </Text>
              {item.kind !== "spend" ? (
                <Text size="sm">{t("count", { count: item.count })}</Text>
              ) : null}
              {item.at ? (
                <Text size="sm" c="dimmed">
                  {format.dateTime(new Date(item.at), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </Text>
              ) : null}
            </Group>
          ))}
          <Title order={2}>{t("agents")}</Title>
          {view.agents.length === 0 ? (
            <Text c="dimmed">{t("noAgents")}</Text>
          ) : (
            <Table.ScrollContainer minWidth={760}>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("agent")}</Table.Th>
                    <Table.Th>{t("owner")}</Table.Th>
                    <Table.Th>{t("status")}</Table.Th>
                    {measures.map(([label]) => (
                      <Table.Th key={label}>{label}</Table.Th>
                    ))}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {view.agents.map((agent) => (
                    <Table.Tr key={agent.id}>
                      <Table.Td>{agent.name}</Table.Td>
                      <Table.Td>{agent.ownerName ?? t("noOwner")}</Table.Td>
                      <Table.Td>{t(`state.${agent.state}`)}</Table.Td>
                      {measures.map(([label, read]) => (
                        <Table.Td key={label}>
                          <Text size="sm">{read(agent.month)}</Text>
                          <Text size="xs" c="dimmed">
                            {t("before", { value: read(agent.previous) })}
                          </Text>
                        </Table.Td>
                      ))}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
          <Group>
            <Button
              variant="default"
              onClick={() =>
                void client.teamView
                  .review(teamID, { month })
                  .then(load)
                  .catch(() => setFailed(true))
              }
            >
              {t("markReviewed")}
            </Button>
            <Text size="sm" c="dimmed">
              {view.review
                ? t("reviewed", {
                    name: view.review.by,
                    date: format.dateTime(new Date(view.review.at), {
                      dateStyle: "medium",
                    }),
                  })
                : t("notReviewed")}
            </Text>
          </Group>
        </>
      ) : null}
    </Stack>
  );
}

/** The last twelve months in UTC, newest first. */
function months() {
  const now = new Date();
  return Array.from({ length: 12 }, (_, index) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1))
      .toISOString()
      .slice(0, 7),
  );
}
