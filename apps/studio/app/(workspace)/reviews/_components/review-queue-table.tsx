"use client";

import { Anchor, Button, Group, Stack, Text } from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { formatDateTimeValue } from "@/app/_lib/format";
import {
  DEFAULT_REVIEW_FILTER,
  type ReviewFilter,
  type ReviewQueueRow,
} from "../_lib/queue";
import type { DecisionKind } from "./review-decision-modal";

export function ReviewQueueTable({
  filter,
  rows,
  loading,
  error,
  pending,
  onRetry,
  onDecision,
  onFilterChange,
}: {
  filter: ReviewFilter;
  rows: ReviewQueueRow[];
  loading: boolean;
  error?: string;
  pending: boolean;
  onRetry: () => void;
  onDecision: (kind: DecisionKind, review: ToolboxReview.Record) => void;
  onFilterChange: (filter: ReviewFilter) => void;
}) {
  const t = useTranslations("Reviews");
  const format = useFormatter();

  const columns: DataTableColumn<ReviewQueueRow>[] = [
    {
      key: "toolbox",
      header: t("table.columns.toolbox"),
      render: ({ review, toolbox }) => (
        <Stack gap={2}>
          <Anchor
            component={Link}
            href={`/toolboxes/${review.toolboxID}`}
            size="sm"
            fw={500}
          >
            {toolbox.name}
          </Anchor>
          <Text size="xs" c="dimmed" ff="monospace">
            {toolbox.prefix ?? "—"}
          </Text>
          <Text size="xs" c="dimmed">
            {t("table.owner")}:{" "}
            {toolbox.summary ? (toolbox.owner ?? t("table.noOwner")) : "—"}
          </Text>
        </Stack>
      ),
    },
    {
      key: "draft",
      header: t("table.columns.draft"),
      render: ({ review }) => (
        <Stack gap={2}>
          <Text size="sm" fw={500}>
            {t("draftVersion", { version: review.version })}
          </Text>
          <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
            {review.hash}
          </Text>
        </Stack>
      ),
    },
    {
      key: "submitter",
      header: t("table.columns.submitter"),
      render: ({ review }) => <Text size="sm">{review.submitterName}</Text>,
    },
    {
      key: "submitted",
      header: t("table.columns.submitted"),
      render: ({ review }) => (
        <Text size="sm" component="time" dateTime={review.createdAt}>
          {formatDateTimeValue(review.createdAt, format.dateTime)}
        </Text>
      ),
    },
    {
      key: "state",
      header: t("table.columns.state"),
      render: ({ review }) => (
        <StatusBadge kind="toolboxReview" value={review.state} />
      ),
    },
    {
      key: "note",
      header: t("table.columns.note"),
      render: ({ review }) =>
        review.note ? (
          <Text size="sm">{review.note}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            —
          </Text>
        ),
    },
    {
      key: "decision",
      header: t("table.columns.decision"),
      render: ({ review }) =>
        review.state === "pending" ? (
          <Text size="sm" c="dimmed">
            {t("pendingDecision")}
          </Text>
        ) : (
          <Stack gap={2}>
            {review.reviewerName && (
              <Text size="sm">
                {t("reviewedBy", { name: review.reviewerName })}
              </Text>
            )}
            {review.decidedAt && (
              <Text size="xs" c="dimmed">
                <time dateTime={review.decidedAt}>
                  {t("decidedAt", {
                    value: formatDateTimeValue(
                      review.decidedAt,
                      format.dateTime,
                    ),
                  })}
                </time>
              </Text>
            )}
            {review.decisionNote && (
              <Text size="sm">
                {t("decisionNoteValue", { value: review.decisionNote })}
              </Text>
            )}
            {review.publishedVersion !== null && (
              <Text size="xs" c="dimmed">
                {t("publishedVersion", { version: review.publishedVersion })}
              </Text>
            )}
          </Stack>
        ),
    },
    {
      key: "actions",
      header: t("table.columns.actions"),
      align: "right",
      render: ({ review, toolbox }) => (
        <Group gap="xs" justify="flex-end" wrap="wrap">
          <Button
            component={Link}
            href={`/toolboxes/${review.toolboxID}`}
            size="xs"
            variant="subtle"
          >
            {t("openToolbox")}
          </Button>
          {review.state === "pending" && (
            <>
              <Button
                type="button"
                size="xs"
                color="green"
                aria-label={t("approveLabel", {
                  name: `${toolbox.name} v${review.version}`,
                })}
                disabled={pending}
                onClick={() => onDecision("approve", review)}
              >
                {t("approve")}
              </Button>
              <Button
                type="button"
                size="xs"
                color="red"
                variant="default"
                aria-label={t("rejectLabel", {
                  name: `${toolbox.name} v${review.version}`,
                })}
                disabled={pending}
                onClick={() => onDecision("reject", review)}
              >
                {t("reject")}
              </Button>
            </>
          )}
        </Group>
      ),
    },
  ];

  const empty =
    rows.length === 0 && !loading && error === undefined ? (
      filter === "all" ? (
        <EmptyState
          title={t("empty.all.title")}
          description={t("empty.all.description")}
          tone="global"
        />
      ) : filter === DEFAULT_REVIEW_FILTER ? (
        <EmptyState
          title={t(`empty.${filter}.title`)}
          description={t(`empty.${filter}.description`)}
          tone="global"
        />
      ) : (
        <EmptyState
          title={t(`empty.${filter}.title`)}
          description={t(`empty.${filter}.description`)}
          tone="filtered"
          onClearFilters={() => onFilterChange(DEFAULT_REVIEW_FILTER)}
        />
      )
    ) : undefined;

  return (
    <DataTable
      ariaLabel={t("table.label")}
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.review.id}
      loading={loading}
      error={error}
      onRetry={onRetry}
      minWidth={1120}
      empty={empty}
    />
  );
}
