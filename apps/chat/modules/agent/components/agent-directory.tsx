"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { AgentDirectory } from "@xone/contracts/agent-directory";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

import { client } from "@/modules/auth/client";
import { AccessRequestForm } from "./access-request-form";
import { MyAgents } from "./my-agents";

/** Several hundred cards at once make the page slow to use, so it draws them a page at a time. */
const PAGE_SIZE = 50;

export function AgentDirectoryPage() {
  const t = useTranslations("Directory");
  const format = useFormatter();
  const [query, setQuery] = useState("");
  const [cards, setCards] = useState<AgentDirectory.Card[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    let current = true;
    client.agent
      .directory()
      .then((listed) => {
        if (current) setCards(listed);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!cards) return [];
    if (!needle) return cards;
    return cards.filter((card) =>
      [card.name, card.purpose, card.description, card.category].some((text) =>
        text.toLowerCase().includes(needle),
      ),
    );
  }, [cards, query]);

  const featured = visible.filter((card) => card.featured);
  // Grouped before it is cut, so "Show more" only ever adds cards below the ones already on screen.
  const shown = [...new Set(visible.map((card) => card.category))]
    .flatMap((category) => visible.filter((card) => card.category === category))
    .slice(0, limit);
  const categories = [...new Set(shown.map((card) => card.category))];

  return (
    <Stack p="lg" gap="md" maw={960} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href="/">{t("back")}</Anchor>
      </Group>
      <MyAgents />
      <Text c="dimmed">{t("intro")}</Text>
      <TextInput
        label={t("search")}
        placeholder={t("searchHint")}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setLimit(PAGE_SIZE);
        }}
      />
      {failed ? <Alert color="red">{t("failed")}</Alert> : null}
      {!cards && !failed ? <Loader aria-label={t("loading")} /> : null}
      {cards && visible.length === 0 ? <Text>{t("empty")}</Text> : null}
      {featured.length ? (
        <Stack gap="sm">
          <Title order={2}>{t("featured")}</Title>
          {featured.map((card) => (
            <Text key={card.id}>{card.name}</Text>
          ))}
        </Stack>
      ) : null}
      {categories.map((category) => (
        <Stack key={category} gap="sm">
          <Title order={2}>{category}</Title>
          {shown
            .filter((card) => card.category === category)
            .map((card) => (
              <Card key={card.id} withBorder padding="md">
                <Stack gap="xs">
                  <Group justify="space-between">
                    <Text fw={600}>{card.name}</Text>
                    <Badge variant="light">{card.category}</Badge>
                  </Group>
                  <Text>{card.purpose}</Text>
                  <Text size="sm">
                    {card.actsAs === "agent" ? t("agentAccess") : t("myAccess")}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {t("owner", { name: card.ownerName ?? t("noOwner") })}
                  </Text>
                  <Text size="sm" c="dimmed">
                    {card.lastReviewedAt
                      ? t("reviewed", {
                          date: format.dateTime(new Date(card.lastReviewedAt), {
                            dateStyle: "medium",
                          }),
                        })
                      : t("notReviewed")}
                  </Text>
                  <Text size="sm">
                    {t("reads")}:{" "}
                    {card.reads.length ? card.reads.join("; ") : t("nothing")}
                  </Text>
                  <Text size="sm">
                    {t("changes")}:{" "}
                    {card.changes.length
                      ? card.changes.join("; ")
                      : t("nothing")}
                  </Text>
                  {card.connections.length ? (
                    <Text size="sm">
                      {t("connections")}: {card.connections.join("; ")}
                    </Text>
                  ) : null}
                  {card.accessNote ? <Alert>{card.accessNote}</Alert> : null}
                  <Text size="sm">
                    {t("examples")}: {card.examples.join(" ")}
                  </Text>
                  {card.usable ? (
                    <Anchor href={`/?agent=${encodeURIComponent(card.id)}`}>
                      {t("start")}
                    </Anchor>
                  ) : (
                    <Text size="sm">{t("cannotUse")}</Text>
                  )}
                  {card.canRequest ? (
                    <AccessRequestForm
                      agentID={card.id}
                      openRequestID={card.openRequestID}
                      onSent={() => {
                        void client.agent
                          .directory()
                          .then(setCards)
                          .catch(() => undefined);
                      }}
                    />
                  ) : null}
                </Stack>
              </Card>
            ))}
        </Stack>
      ))}
      {shown.length < visible.length ? (
        <Button variant="default" onClick={() => setLimit(limit + PAGE_SIZE)}>
          {t("showMore")}
        </Button>
      ) : null}
    </Stack>
  );
}
