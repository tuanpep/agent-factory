"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError, type MappedError } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  DEFAULT_REVIEW_FILTER,
  indexToolboxes,
  isReviewFilter,
  joinReviewQueue,
  parseReviewFilter,
  queueDecisionInput,
  REVIEW_STATES,
  reviewQueueQuery,
  toReviewSearch,
  type ReviewFilter,
  type ReviewQueueRow,
} from "../_lib/queue";

const loadToolboxes = () => client.toolbox.list();

type DecisionKind = "approve" | "reject";

type Decision = {
  kind: DecisionKind;
  review: ToolboxReview.Record;
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Admin P1 queue: filter reviews by state, join toolbox summaries and decide pending ones. */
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

  const [notice, setNotice] = useState<string>();
  const [decision, setDecision] = useState<Decision>();
  const [decisionNote, setDecisionNote] = useState("");
  const [noteError, setNoteError] = useState<string>();
  const [decisionError, setDecisionError] = useState<MappedError>();
  const { pending, runDetailed } = useAction();
  const inFlight = useRef(false);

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
    setNotice(undefined);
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

  function reloadData() {
    invalidate("review.queue");
    invalidate("toolbox.list");
    queue.reload();
    toolboxes.reload();
  }

  function openDecision(kind: DecisionKind, review: ToolboxReview.Record) {
    setNotice(undefined);
    setDecision({ kind, review });
    setDecisionNote("");
    setNoteError(undefined);
    setDecisionError(undefined);
  }

  function closeDecision() {
    setDecision(undefined);
    setDecisionNote("");
    setNoteError(undefined);
    setDecisionError(undefined);
  }

  async function confirmDecision(): Promise<boolean> {
    if (!decision || inFlight.current) return false;
    const found = queueDecisionInput(decision.review, decisionNote);
    if ("issues" in found) {
      setNoteError(found.issues.note ?? Object.values(found.issues)[0] ?? "");
      document.getElementById(fieldAnchorId("note"))?.focus();
      return false;
    }
    setNoteError(undefined);
    setDecisionError(undefined);
    inFlight.current = true;
    try {
      const { kind, review } = decision;
      const done = await runDetailed(async () => {
        if (kind === "approve") {
          await client.toolbox.approve(
            review.toolboxID,
            review.id,
            found.input,
          );
          return;
        }
        await client.toolbox.reject(review.toolboxID, review.id, found.input);
      });
      if ("failure" in done) {
        setDecisionError(mapError(done.failure));
        return false;
      }
      setDecisionNote("");
      invalidate("review.queue");
      invalidate("toolbox.list");
      const toolboxName = index.get(review.toolboxID)?.name ?? review.toolboxID;
      setNotice(
        t(kind === "approve" ? "notices.approved" : "notices.rejected", {
          name: toolboxName,
          version: review.version,
        }),
      );
      return true;
    } finally {
      inFlight.current = false;
    }
  }

  function reloadAfterConflict() {
    setDecision(undefined);
    setDecisionNote("");
    setNoteError(undefined);
    setDecisionError(undefined);
    setNotice(undefined);
    reloadData();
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

  const decisionToolboxName = decision
    ? (index.get(decision.review.toolboxID)?.name ?? decision.review.toolboxID)
    : "";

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
                onClick={() => openDecision("approve", review)}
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
                onClick={() => openDecision("reject", review)}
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
      <Stack gap="md">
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
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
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
      <ConfirmModal
        opened={decision !== undefined}
        onClose={closeDecision}
        onConfirm={confirmDecision}
        title={
          decision
            ? t(
                decision.kind === "approve"
                  ? "decision.approveTitle"
                  : "decision.rejectTitle",
                {
                  name: decisionToolboxName,
                  version: decision.review.version,
                },
              )
            : ""
        }
        confirmLabel={
          decision
            ? t(
                decision.kind === "approve"
                  ? "decision.confirmApprove"
                  : "decision.confirmReject",
              )
            : undefined
        }
        color={decision?.kind === "reject" ? "red" : "green"}
        pending={pending}
      >
        {decision && (
          <Stack gap="sm">
            <Text size="sm">
              {t(
                decision.kind === "approve"
                  ? "decision.approveBody"
                  : "decision.rejectBody",
                {
                  name: decisionToolboxName,
                  version: decision.review.version,
                },
              )}
            </Text>
            <Textarea
              id={fieldAnchorId("note")}
              label={t("decision.note")}
              description={t("decision.noteHint")}
              value={decisionNote}
              onChange={(event) => setDecisionNote(event.currentTarget.value)}
              error={noteError}
              errorProps={{ role: "alert" }}
              disabled={pending}
              maxLength={500}
              autosize
              minRows={2}
            />
            {decisionError && (
              <Alert
                color={decisionError.status === 409 ? "yellow" : "red"}
                title={t(
                  decisionError.status === 409
                    ? "decision.conflictTitle"
                    : "decision.failed",
                )}
                role="alert"
              >
                <Stack gap="sm">
                  <Text size="sm">{decisionError.message}</Text>
                  {decisionError.status === 409 && (
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      w="fit-content"
                      onClick={reloadAfterConflict}
                    >
                      {t("reload")}
                    </Button>
                  )}
                </Stack>
              </Alert>
            )}
          </Stack>
        )}
      </ConfirmModal>
    </PageContainer>
  );
}
