"use client";

import { Alert, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { client } from "@/app/_lib/client";
import { useResource } from "@/app/_lib/use-request";

/** The job an agent was asked for, shown to whoever sets it up. */
export function JobDescriptionNote({ agentID }: { agentID: string }) {
  const t = useTranslations("JobDescription");
  const load = useCallback(() => client.jobRequest.list().catch(() => []), []);
  const request = useResource("jobRequest.list", load).data?.find(
    (entry) => entry.agentID === agentID,
  );
  if (!request) return null;
  const { description } = request;
  return (
    <Alert title={t("title", { name: request.requesterName })} variant="light">
      <Text size="sm">{description.purpose}</Text>
      <Text size="sm">
        {t("inScope", { value: description.inScope.join("; ") })}
      </Text>
      <Text size="sm">
        {t("outOfScope", { value: description.outOfScope.join("; ") })}
      </Text>
      <Text size="sm">
        {t("systems", { value: description.systems.join("; ") })}
      </Text>
      <Text size="sm">{t("limits", { value: description.limits })}</Text>
      <Text size="sm">
        {t("measures", { value: description.measures.join("; ") })}
      </Text>
      <Text size="sm">{t("contact", { name: request.contactName })}</Text>
    </Alert>
  );
}
