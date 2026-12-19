"use client";

import { Alert, Button, Select, Stack, Text } from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";

import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError, type MappedError } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { invalidateEvent, Keys } from "@/app/_lib/keys";
import { useAction, useResource } from "@/app/_lib/use-request";
import {
  indexToolboxes,
  isReviewFilter,
  joinReviewQueue,
  parseReviewFilter,
  queueDecisionInput,
  reviewQueueQuery,
  reviewToolbox,
  REVIEW_STATES,
  toReviewSearch,
  type ReviewFilter,
} from "../_lib/queue";
import {
  ReviewDecisionModal,
  type Decision,
  type DecisionKind,
} from "./review-decision-modal";
import { ReviewQueueTable } from "./review-queue-table";

const loadToolboxes = () => client.toolbox.list();

/** Admin P1 queue: filter reviews by state, join toolbox summaries and decide pending ones. */
export function ReviewQueue() {
  const t = useTranslations("Reviews");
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
  const queue = useResource(Keys.review.queue(filter), loadQueue);
  const toolboxes = useResource(Keys.toolbox.list, loadToolboxes);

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
    invalidateEvent("toolbox.reviewDecided");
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
      invalidateEvent("toolbox.reviewDecided");
      const toolboxName = reviewToolbox(index, review.toolboxID).name;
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
    ? reviewToolbox(index, decision.review.toolboxID).name
    : "";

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
        <ReviewQueueTable
          filter={filter}
          rows={rows}
          loading={loading}
          error={loadError}
          pending={pending}
          onRetry={retryLoad}
          onDecision={openDecision}
          onFilterChange={updateFilter}
        />
      </Stack>
      <ReviewDecisionModal
        decision={decision}
        toolboxName={decisionToolboxName}
        note={decisionNote}
        noteError={noteError}
        error={decisionError}
        pending={pending}
        onNoteChange={setDecisionNote}
        onClose={closeDecision}
        onConfirm={confirmDecision}
        onReloadAfterConflict={reloadAfterConflict}
      />
    </PageContainer>
  );
}
