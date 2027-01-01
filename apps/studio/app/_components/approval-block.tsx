"use client";

import { Text } from "@mantine/core";
import type { Approval } from "@xone/contracts/approval";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { client } from "@/app/_lib/client";
import { useResource } from "@/app/_lib/use-request";

export type ApprovalBlockReason = NonNullable<Approval.Item["blocked"]>;

/** Why the signed-in person may not approve this review, when the server says so. */
export function useApprovalBlock(
  reviewID: string | undefined,
): ApprovalBlockReason | undefined {
  const load = useCallback(
    async () =>
      reviewID
        ? (await client.approval.get(reviewID).catch(() => undefined))?.blocked
        : undefined,
    [reviewID],
  );
  return useResource(`approval.block:${reviewID ?? "none"}`, load).data;
}

export function ApprovalBlockNote({
  reason,
}: {
  reason: ApprovalBlockReason | undefined;
}) {
  const t = useTranslations("Approvals");
  return reason ? (
    <Text size="xs" c="dimmed" role="note">
      {t(`blocked.${reason}`)}
    </Text>
  ) : null;
}
