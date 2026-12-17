"use client";

import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useState } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useAction, useLoad } from "../lib/use-request";
import { queueDecisionInput, reviewStateColor } from "../toolboxes/review";

type Filter = ToolboxReview.State | "all";

const states: ToolboxReview.State[] = [
  "pending",
  "approved",
  "rejected",
  "superseded",
];

export function ReviewQueue() {
  const t = useTranslations("Reviews");
  const [filter, setFilter] = useState<Filter>("pending");
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      const [reviews, toolboxes] = await Promise.all([
        client.review.queue(filter === "all" ? {} : { state: filter }),
        client.toolbox.list(),
      ]);
      return {
        reviews,
        names: Object.fromEntries(
          toolboxes.map((toolbox) => [toolbox.id, toolbox.name]),
        ),
      };
    }, [filter]),
  );

  return (
    <Stack gap="md" maw={1080} mx="auto">
      <PageHeader
        title={t("title")}
        actions={
          <Select
            aria-label={t("filter")}
            data={[
              ...states.map((value) => ({
                value,
                label: t(`states.${value}`),
              })),
              { value: "all", label: t("all") },
            ]}
            value={filter}
            onChange={(value) => {
              if (value) setFilter(value as Filter);
            }}
            allowDeselect={false}
            w={180}
          />
        }
      />
      {!data ? (
        <LoadState error={error} />
      ) : data.reviews.length === 0 ? (
        <Text c="dimmed">{t("empty")}</Text>
      ) : (
        <Card>
          <Table.ScrollContainer minWidth={780}>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("toolbox")}</Table.Th>
                  <Table.Th>{t("version")}</Table.Th>
                  <Table.Th>{t("submitter")}</Table.Th>
                  <Table.Th>{t("state")}</Table.Th>
                  <Table.Th>{t("submittedAt")}</Table.Th>
                  <Table.Th>{t("actions")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.reviews.map((review) => (
                  <ReviewRow
                    key={review.id}
                    review={review}
                    toolboxName={
                      data.names[review.toolboxID] ?? review.toolboxID
                    }
                    onDone={reload}
                  />
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
    </Stack>
  );
}

function ReviewRow({
  review,
  toolboxName,
  onDone,
}: {
  review: ToolboxReview.Record;
  toolboxName: string;
  onDone: () => void;
}) {
  const t = useTranslations("Reviews");
  const [note, setNote] = useState("");
  const [issue, setIssue] = useState<string>();
  const { pending, error, runDetailed } = useAction();
  const decided = review.state !== "pending";

  async function decide(kind: "approve" | "reject") {
    const found = queueDecisionInput(review, note);
    setIssue(
      "issues" in found
        ? (found.issues.note ?? Object.values(found.issues)[0])
        : undefined,
    );
    if ("issues" in found) return;
    const done = await runDetailed(async () => {
      if (kind === "approve") {
        await client.toolbox.approve(review.toolboxID, review.id, found.input);
        return;
      }
      await client.toolbox.reject(review.toolboxID, review.id, found.input);
    });
    if ("value" in done) setNote("");
    onDone();
  }

  return (
    <Table.Tr>
      <Table.Td>
        <Anchor component={Link} href={`/toolboxes/${review.toolboxID}`}>
          {toolboxName}
        </Anchor>
      </Table.Td>
      <Table.Td>{t("versionLabel", { version: review.version })}</Table.Td>
      <Table.Td>
        <Text size="sm">{review.submitterName}</Text>
        {review.note && (
          <Text size="xs" c="dimmed">
            {review.note}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Badge variant="light" color={reviewStateColor(review.state)}>
          {t(`states.${review.state}`)}
        </Badge>
      </Table.Td>
      <Table.Td>
        <Text size="xs">{review.createdAt}</Text>
      </Table.Td>
      <Table.Td>
        {decided ? (
          <Text size="xs" c="dimmed">
            {review.reviewerName ?? "—"}
            {review.decisionNote ? ` · ${review.decisionNote}` : ""}
          </Text>
        ) : (
          <Stack gap={4}>
            <TextInput
              size="xs"
              aria-label={t("decisionNote")}
              placeholder={t("decisionNote")}
              value={note}
              onChange={(event) => setNote(event.currentTarget.value)}
              error={issue}
              disabled={pending}
            />
            <Group gap="xs">
              <Button
                size="xs"
                color="green"
                loading={pending}
                disabled={pending}
                onClick={() => void decide("approve")}
              >
                {t("approve")}
              </Button>
              <Button
                size="xs"
                color="red"
                variant="default"
                disabled={pending}
                onClick={() => void decide("reject")}
              >
                {t("reject")}
              </Button>
            </Group>
            {error && (
              <Text size="xs" c="red">
                {error}
              </Text>
            )}
          </Stack>
        )}
      </Table.Td>
    </Table.Tr>
  );
}
