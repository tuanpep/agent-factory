"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { errorMessage } from "@/app/_lib/errors";
import {
  canApprove,
  canDirectPublish,
  canSubmit,
  isAdmin,
  ownsToolbox,
} from "@/app/_lib/roles";
import { ReviewRecordDetails } from "./review-record-details";
import type { Loadable } from "./types";
import type { VersionActions } from "./use-version-actions";

export function ReviewSection({
  detail,
  user,
  dirty,
  actions,
  reviews,
}: {
  detail: Toolbox.Detail;
  user: Auth.User;
  dirty: boolean;
  actions: VersionActions;
  reviews: Loadable<ToolboxReview.Record[]>;
}) {
  const t = useTranslations("Toolboxes.versions");
  const {
    publishNote,
    setPublishNote,
    submitNote,
    setSubmitNote,
    decisionNote,
    setDecisionNote,
    reviewIssues,
    reviewError,
    publishPending,
    submitPending,
    approvePending,
    rejectPending,
    blocked,
    handlePublish,
    handleSubmit,
    openDecision,
  } = actions;

  const directPublish = canDirectPublish(user, detail);
  const ownerContributor = !isAdmin(user) && ownsToolbox(user, detail.ownerID);
  const canSubmitNow = canSubmit(user, detail);
  const canDecide = detail.review !== null && canApprove(user, detail.review);
  const submitDisabled = blocked || !canSubmitNow || dirty;
  const submitReason =
    detail.reviewState === "pending"
      ? t("review.reason.reviewPending")
      : dirty
        ? t("review.reason.dirtySubmit")
        : undefined;
  const publishDisabled = blocked || dirty;
  const publishReason = dirty ? t("review.reason.dirtyPublish") : undefined;

  return (
    <FormSection id="versions-review" title={t("review.title")}>
      <Card withBorder padding="sm" radius="sm">
        <Stack gap="sm">
          <Group gap="xs" wrap="wrap">
            {detail.reviewState ? (
              <StatusBadge kind="toolboxReview" value={detail.reviewState} />
            ) : (
              <Text size="sm" c="dimmed">
                {t("review.none")}
              </Text>
            )}
          </Group>
          {detail.review ? (
            <ReviewRecordDetails record={detail.review} />
          ) : (
            <Text size="sm" c="dimmed">
              {t("review.noReview")}
            </Text>
          )}
        </Stack>
      </Card>

      {directPublish && (
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              {t("review.publishTitle")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("review.publishHint")}
            </Text>
            <Textarea
              id={fieldAnchorId("publishNote")}
              label={t("review.publishNote")}
              value={publishNote}
              onChange={(event) => setPublishNote(event.currentTarget.value)}
              error={reviewIssues.note}
              errorProps={{ role: "alert" }}
              maxLength={500}
              autosize
              minRows={2}
            />
            {publishReason && (
              <Text size="xs" c="dimmed">
                {publishReason}
              </Text>
            )}
            <Group gap="sm">
              <Button
                type="button"
                loading={publishPending}
                disabled={publishDisabled}
                onClick={() => void handlePublish()}
              >
                {t("review.publish")}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {isAdmin(user) && !directPublish && !canDecide && (
        <Alert color="blue">
          <Text size="sm">
            {detail.reviewState === "pending"
              ? t("review.adminReviewHint")
              : t("review.adminNoReviewHint")}
          </Text>
        </Alert>
      )}
      {isAdmin(user) && !directPublish && canDecide && (
        <Alert color="blue">
          <Text size="sm">{t("review.adminReviewHint")}</Text>
        </Alert>
      )}

      {ownerContributor && (
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              {t("review.submitTitle")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("review.submitHint")}
            </Text>
            <Textarea
              id={fieldAnchorId("submitNote")}
              label={t("review.submitNote")}
              value={submitNote}
              onChange={(event) => setSubmitNote(event.currentTarget.value)}
              error={reviewIssues.note}
              errorProps={{ role: "alert" }}
              maxLength={500}
              autosize
              minRows={2}
            />
            {submitReason && (
              <Text size="xs" c="dimmed">
                {submitReason}
              </Text>
            )}
            <Group gap="sm">
              <Button
                type="button"
                variant="default"
                loading={submitPending}
                disabled={submitDisabled}
                onClick={() => void handleSubmit()}
              >
                {t("review.submit")}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {!isAdmin(user) && !ownerContributor && (
        <Alert color="yellow">
          <Text size="sm">{t("review.ownerOnlyHint")}</Text>
        </Alert>
      )}

      {canDecide && detail.review && (
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Text size="sm" fw={600}>
              {t("review.decisionTitle")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("review.decisionHint")}
            </Text>
            <Textarea
              id={fieldAnchorId("decisionNote")}
              label={t("review.decisionNote")}
              value={decisionNote}
              onChange={(event) => setDecisionNote(event.currentTarget.value)}
              error={reviewIssues.note}
              errorProps={{ role: "alert" }}
              maxLength={500}
              autosize
              minRows={2}
            />
            <Group gap="sm">
              <Button
                type="button"
                color="green"
                loading={approvePending}
                disabled={blocked}
                onClick={() => openDecision("approve")}
              >
                {t("review.approve")}
              </Button>
              <Button
                type="button"
                color="red"
                variant="default"
                loading={rejectPending}
                disabled={blocked}
                onClick={() => openDecision("reject")}
              >
                {t("review.reject")}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      {reviewError && (
        <Alert color="red" title={t("review.failed")} role="alert">
          <Text size="sm">{reviewError}</Text>
        </Alert>
      )}

      <Stack gap="sm">
        <Text size="sm" fw={600}>
          {t("review.historyTitle")}
        </Text>
        {reviews.data === undefined && reviews.error !== undefined ? (
          <LoadState
            error={errorMessage(reviews.error)}
            onRetry={reviews.reload}
          />
        ) : reviews.data === undefined ? (
          <LoadState />
        ) : reviews.data.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("review.historyEmpty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {reviews.data.map((record) => (
              <Card key={record.id} withBorder padding="sm" radius="sm">
                <ReviewRecordDetails record={record} />
              </Card>
            ))}
          </Stack>
        )}
      </Stack>
    </FormSection>
  );
}
