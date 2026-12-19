"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { useResource } from "@/app/_lib/use-request";
import {
  DEFAULT_REVIEW_FILTER,
  indexToolboxes,
  isReviewFilter,
  joinReviewQueue,
  parseReviewFilter,
  REVIEW_STATES,
  reviewHref,
  reviewQueueQuery,
  toReviewSearch,
  type ReviewFilter,
  type ReviewQueueRow,
} from "../_lib/queue";

const loadToolboxes = () => client.toolbox.list();

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Admin P1 work queue. Pending rows open the toolbox tab that owns the review. */
export function ReviewQueue() {
  const t = useTranslations("Reviews");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const filter = useMemo(
    () => parseReviewFilter(new URLSearchParams(searchString)),
    [searchString],
  );

  const loadQueue = useCallback(
    () => client.review.queue(reviewQueueQuery(filter)),
    [filter],
  );
  const queue = useResource(`review.queue:${filter}`, loadQueue);
  const toolboxes = useResource("toolbox.list", loadToolboxes);

  const index = useMemo(
    () => indexToolboxes(toolboxes.data ?? []),
    [toolboxes.data],
  );
  const rows = useMemo(
    () => joinReviewQueue(index, queue.data ?? []),
    [index, queue.data],
  );

  function updateFilter(next: ReviewFilter) {
    if (next === filter) return;
    router.replace(withQuery(pathname, toReviewSearch(next)), {
      scroll: false,
    });
  }

  function retryLoad() {
    if (queue.data === undefined || queue.error !== undefined) queue.reload();
    if (toolboxes.data === undefined || toolboxes.error !== undefined) {
      toolboxes.reload();
    }
  }

  const queueFailed = queue.data === undefined && queue.error !== undefined;
  const toolboxFailed =
    toolboxes.data === undefined && toolboxes.error !== undefined;
  const loading =
    !queueFailed &&
    (queue.data === undefined ||
      (toolboxes.data === undefined && !toolboxFailed));
  const loadError = queueFailed ? errorMessage(queue.error) : undefined;
  const toolboxLoadError = toolboxFailed
    ? errorMessage(toolboxes.error)
    : undefined;

  const columns: DataTableColumn<ReviewQueueRow>[] = [
    {
      key: "toolbox",
      header: t("table.columns.toolbox"),
      render: ({ review, toolbox }) => (
        <Stack gap={2}>
          <Anchor component={Link} href={reviewHref(review)} size="sm" fw={500}>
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
          <Group gap={6} wrap="wrap">
            <Text size="sm" fw={500}>
              {t("draftVersion", { version: review.version })}
            </Text>
            {review.changeID && (
              <Badge variant="light" size="sm">
                {t("changeRequest")}
              </Badge>
            )}
          </Group>
          {review.changeID && review.revision !== undefined && (
            <Text size="xs" c="dimmed">
              {t("changeRevision", { value: review.revision })}
            </Text>
          )}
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
          {formatDate(review.createdAt, locale)}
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
                    value: formatDate(review.decidedAt, locale),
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
      render: ({ review, toolbox }) =>
        review.state === "pending" ? (
          <Button
            component={Link}
            href={reviewHref(review)}
            size="xs"
            aria-label={t("reviewLabel", {
              name: `${toolbox.name} v${review.version}`,
            })}
          >
            {t("review")}
          </Button>
        ) : (
          <Button
            component={Link}
            href={reviewHref(review)}
            size="xs"
            variant="subtle"
            aria-label={t("openToolboxLabel", { name: toolbox.name })}
          >
            {t("openToolbox")}
          </Button>
        ),
    },
  ];

  const empty =
    rows.length === 0 && !loading && loadError === undefined ? (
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
          onClearFilters={() => updateFilter(DEFAULT_REVIEW_FILTER)}
        />
      )
    ) : undefined;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          actions={
            <Select
              aria-label={t("filter.label")}
              data={[
                ...REVIEW_STATES.map((value) => ({
                  value,
                  label: t(`filter.states.${value}`),
                })),
                { value: "all", label: t("filter.all") },
              ]}
              value={filter}
              onChange={(value) => {
                if (isReviewFilter(value)) updateFilter(value);
              }}
              allowDeselect={false}
              w={200}
              comboboxProps={{ withinPortal: true }}
            />
          }
        />
        {toolboxLoadError && (
          <Alert color="yellow" title={t("toolboxLoadFailed")} role="alert">
            <Stack gap="sm">
              <Text size="sm">{toolboxLoadError}</Text>
              <Text size="xs" c="dimmed">
                {t("toolboxLoadHint")}
              </Text>
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={toolboxes.reload}
              >
                {t("toolboxRetry")}
              </Button>
            </Stack>
          </Alert>
        )}
        <DataTable
          ariaLabel={t("table.label")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.review.id}
          loading={loading}
          error={loadError}
          onRetry={retryLoad}
          minWidth={1120}
          empty={empty}
        />
      </Stack>
    </PageContainer>
  );
}
