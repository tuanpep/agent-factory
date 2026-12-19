"use client";

import { Alert, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { FormSection } from "@/app/_components/form-section";
import { canRollback } from "@/app/_lib/roles";
import {
  useToolboxReviews,
  useToolboxVersion,
  useToolboxVersions,
} from "../../_lib/queries";
import { rollbackImpact } from "../../_lib/toolbox-diff";
import { ReviewSection } from "./review-section";
import { RollbackImpactList } from "./rollback-impact-list";
import type { VersionsPanelProps } from "./types";
import { useVersionActions } from "./use-version-actions";
import { VersionList } from "./version-list";
import { VersionStatusCard } from "./version-status-card";

export type { VersionsPanelProps } from "./types";

export function VersionsPanel(props: VersionsPanelProps) {
  const t = useTranslations("Toolboxes.versions");
  if (!props.detail) {
    return (
      <FormSection id="versions" title={t("title")}>
        <Text size="sm" c="dimmed">
          {t("saveFirst")}
        </Text>
      </FormSection>
    );
  }
  return <SavedVersionsPanel {...props} detail={props.detail} />;
}

function SavedVersionsPanel(
  props: VersionsPanelProps & { detail: Toolbox.Detail },
) {
  const {
    detail,
    user,
    expected,
    dirty,
    busy = false,
    onDetailChange,
    onReviewChange,
    onConflict,
    onNavigate,
  } = props;
  const t = useTranslations("Toolboxes.versions");
  const versions = useToolboxVersions(detail.id);
  const reviews = useToolboxReviews(detail.id);

  const [selectedVersion, setSelectedVersion] = useState<number>();
  const versionResource = useToolboxVersion(detail.id, selectedVersion);

  const actions = useVersionActions({
    toolboxID: detail.id,
    review: detail.review,
    expected,
    busy,
    selectedVersion,
    selectedVersionData: versionResource.data?.version,
    onDetailChange,
    onReviewChange,
    onConflict,
  });

  return (
    <Stack gap="lg">
      <VersionStatusCard detail={detail} />

      <VersionList
        detail={detail}
        versions={versions}
        versionResource={versionResource}
        selectedVersion={selectedVersion}
        versionError={actions.versionError}
        rollbackAllowed={canRollback(user, detail)}
        blocked={actions.blocked}
        preparingRollback={actions.preparingRollback}
        onSelectVersion={setSelectedVersion}
        onCloseDetail={() => setSelectedVersion(undefined)}
        onRollback={(version) => void actions.openRollback(version)}
        onNavigate={onNavigate}
      />

      <ReviewSection
        detail={detail}
        user={user}
        dirty={dirty}
        actions={actions}
        reviews={reviews}
      />

      <ConfirmModal
        opened={actions.rollbackTarget !== undefined}
        onClose={actions.closeRollback}
        onConfirm={actions.handleRollback}
        title={
          actions.rollbackTarget
            ? t("rollback.title", { version: actions.rollbackTarget.version })
            : ""
        }
        confirmLabel={t("rollback.confirm")}
        pending={actions.rollbackPending}
      >
        {actions.rollbackTarget && (
          <Stack gap="sm">
            <Text size="sm">
              {t("rollback.note", { target: actions.rollbackTarget.version })}
            </Text>
            <Text size="sm" fw={600}>
              {t("rollback.impactTitle")}
            </Text>
            <RollbackImpactList
              impact={rollbackImpact(
                actions.rollbackTarget.references,
                detail.publishedVersion,
                actions.rollbackTarget.version,
              )}
              onNavigate={onNavigate}
            />
            {actions.rollbackError && (
              <Alert color="red" role="alert">
                <Text size="sm">{actions.rollbackError}</Text>
              </Alert>
            )}
          </Stack>
        )}
      </ConfirmModal>

      <ConfirmModal
        opened={actions.decisionTarget !== undefined}
        onClose={() => actions.setDecisionTarget(undefined)}
        onConfirm={actions.handleDecision}
        title={
          actions.decisionTarget === "approve"
            ? t("review.approveTitle")
            : actions.decisionTarget === "reject"
              ? t("review.rejectTitle")
              : ""
        }
        confirmLabel={
          actions.decisionTarget === "approve"
            ? t("review.approve")
            : actions.decisionTarget === "reject"
              ? t("review.reject")
              : ""
        }
        color={actions.decisionTarget === "approve" ? "green" : "red"}
        pending={actions.approvePending || actions.rejectPending}
      >
        {actions.decisionTarget && detail.review && (
          <Stack gap="sm">
            <Text size="sm">
              {actions.decisionTarget === "approve"
                ? t("review.approveBody", {
                    version: detail.review.version,
                  })
                : t("review.rejectBody")}
            </Text>
            {actions.reviewError && (
              <Alert color="red" role="alert">
                <Text size="sm">{actions.reviewError}</Text>
              </Alert>
            )}
          </Stack>
        )}
      </ConfirmModal>
    </Stack>
  );
}
