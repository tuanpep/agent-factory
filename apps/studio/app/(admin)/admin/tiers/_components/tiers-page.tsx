"use client";

import { Alert, Button, Group, Select, Stack, Text } from "@mantine/core";
import type { AgentRecord } from "@xone/contracts/agent-record";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { invalidate, useResource } from "@/app/_lib/use-request";

const TIERS = ["read-only", "assisted", "sensitive"] as const;

export function TiersPage() {
  const t = useTranslations("Tiers");
  const load = useCallback(() => client.agent.tierObserve(), []);
  const resource = useResource("agent.tiers", load);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();

  const save = async (
    row: AgentRecord.TierReport,
    riskTier: AgentRecord.RiskTier,
  ) => {
    setPending(row.agentID);
    setError(undefined);
    try {
      const record = await client.agent.record(row.agentID);
      await client.agent.tierRecord(row.agentID, {
        riskTier,
        expectedRevision: record.revision,
      });
      invalidate("agent.tiers");
      resource.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <PageContainer>
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text>{t("description")}</Text>
        {error && <Alert color="red">{error}</Alert>}
        {resource.data === undefined ? (
          <LoadState
            error={
              resource.error === undefined
                ? undefined
                : errorMessage(resource.error)
            }
            onRetry={resource.reload}
          />
        ) : resource.data.length === 0 ? (
          <Text>{t("empty")}</Text>
        ) : (
          resource.data.map((row) => (
            <Stack key={row.agentID} gap="xs">
              <Text fw={600}>{row.name}</Text>
              <Text size="sm">
                {t("proposed", { tier: t(row.proposed) })}
                {row.pendingRelease ? ` · ${t("pending")}` : ""}
              </Text>
              <Group>
                <Select
                  aria-label={t("tier")}
                  data={TIERS.map((tier) => ({ value: tier, label: t(tier) }))}
                  value={row.riskTier}
                  placeholder={t("unset")}
                  onChange={(value) => {
                    if (
                      value === "read-only" ||
                      value === "assisted" ||
                      value === "sensitive"
                    )
                      void save(row, value);
                  }}
                  disabled={pending === row.agentID}
                />
              </Group>
              {row.changes.length > 0 && (
                <Text size="sm">
                  {t("changes", {
                    tools: row.changes
                      .map(
                        (change) =>
                          `${change.tool}: ${change.from} → ${change.to}`,
                      )
                      .join(", "),
                  })}
                </Text>
              )}
            </Stack>
          ))
        )}
        <Button variant="default" onClick={() => resource.reload()}>
          {t("reload")}
        </Button>
      </Stack>
    </PageContainer>
  );
}
