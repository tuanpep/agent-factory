"use client";

import { Alert, Button, Stack, Text, Textarea } from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useTranslations } from "next-intl";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import type { MappedError } from "@/app/_lib/errors";

export type DecisionKind = "approve" | "reject";

export type Decision = {
  kind: DecisionKind;
  review: ToolboxReview.Record;
};

export function ReviewDecisionModal({
  decision,
  toolboxName,
  note,
  noteError,
  error,
  pending,
  onNoteChange,
  onClose,
  onConfirm,
  onReloadAfterConflict,
}: {
  decision?: Decision;
  toolboxName: string;
  note: string;
  noteError?: string;
  error?: MappedError;
  pending: boolean;
  onNoteChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => Promise<boolean | undefined>;
  onReloadAfterConflict: () => void;
}) {
  const t = useTranslations("Reviews");

  return (
    <ConfirmModal
      opened={decision !== undefined}
      onClose={onClose}
      onConfirm={onConfirm}
      title={
        decision
          ? t(
              decision.kind === "approve"
                ? "decision.approveTitle"
                : "decision.rejectTitle",
              {
                name: toolboxName,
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
                name: toolboxName,
                version: decision.review.version,
              },
            )}
          </Text>
          <Textarea
            label={t("decision.note")}
            description={t("decision.noteHint")}
            value={note}
            onChange={(event) => onNoteChange(event.currentTarget.value)}
            error={noteError}
            disabled={pending}
            maxLength={500}
            autosize
            minRows={2}
          />
          {error && (
            <Alert
              color={error.status === 409 ? "yellow" : "red"}
              title={t(
                error.status === 409
                  ? "decision.conflictTitle"
                  : "decision.failed",
              )}
              role="alert"
            >
              <Stack gap="sm">
                <Text size="sm">{error.message}</Text>
                {error.status === 409 && (
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    w="fit-content"
                    onClick={onReloadAfterConflict}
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
  );
}
