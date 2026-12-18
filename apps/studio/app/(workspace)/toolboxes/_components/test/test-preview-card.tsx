"use client";

import { Alert, Button, Card, Group, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { StatusBadge } from "@/app/_components/status-badge";
import { RequestDetails } from "./request-details";

export type PendingPreview = {
  operation: string;
  arguments: Record<string, unknown>;
  fingerprint: string;
  result: Toolbox.TestResult;
};

export function TestPreviewCard({
  preview,
  current,
  stale,
  risk,
  pending,
  onConfirm,
  onCancel,
}: {
  preview?: PendingPreview;
  current: boolean;
  stale: boolean;
  risk: Toolbox.Risk;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Toolboxes");

  if (stale) {
    return (
      <Alert color="yellow" role="status">
        <Text size="sm">{t("test.previewStale")}</Text>
      </Alert>
    );
  }
  if (!current || !preview) return null;

  return (
    <Card withBorder padding="sm" radius="sm">
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap">
          <Text fw={600} size="sm">
            {t("test.previewTitle")}
          </Text>
          <StatusBadge kind="risk" value={risk} />
        </Group>
        <Text size="sm" c="dimmed">
          {t("test.preview.hint")}
        </Text>
        <RequestDetails request={preview.result.request} />
        <Group gap="sm">
          <Button
            type="button"
            onClick={onConfirm}
            loading={pending}
            disabled={pending}
          >
            {t("test.confirm")}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={onCancel}
            disabled={pending}
          >
            {t("test.cancel")}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
