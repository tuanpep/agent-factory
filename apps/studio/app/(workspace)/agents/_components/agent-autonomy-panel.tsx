"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Autonomy } from "@xone/contracts/autonomy";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { DataTable } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage, statusOf } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";

/** Probation and earned autonomy of one agent. Shown to the owner, the backup and admins. */
export function AgentAutonomyPanel({ agentID }: { agentID: string }) {
  const t = useTranslations("Autonomy");
  const { user } = useAuth();
  const [status, setStatus] = useState<Autonomy.Status>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [runID, setRunID] = useState("");
  const [tool, setTool] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(
    () =>
      Promise.resolve()
        .then(() => client.autonomy.status(agentID))
        .then(setStatus, (cause: unknown) => {
          if (statusOf(cause) !== 403 && statusOf(cause) !== 404)
            setError(errorMessage(cause));
        }),
    [agentID],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!status) return error ? <Alert color="red">{error}</Alert> : null;

  async function act(change: () => Promise<unknown>) {
    setPending(true);
    setError(undefined);
    try {
      await change();
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  const { thresholds, probation } = status;

  return (
    <FormSection title={t("title")} description={t("description")}>
      <Stack gap="sm">
        {error ? <Alert color="red">{error}</Alert> : null}
        {status.enabled ? null : <Text size="sm">{t("off")}</Text>}
        {status.state === "probation" ? (
          <Alert color="yellow" title={t("probation")}>
            <Stack gap="xs" align="flex-start">
              <Text size="sm">
                {t("probationEvidence", {
                  runs: probation.runs,
                  needed: thresholds.minRuns,
                  reversals: probation.reversals,
                })}
              </Text>
              {isAdmin(user) ? (
                <Button
                  size="xs"
                  loading={pending}
                  disabled={!probation.eligible}
                  onClick={() =>
                    void act(() => client.autonomy.graduate(agentID))
                  }
                >
                  {t("graduate")}
                </Button>
              ) : null}
            </Stack>
          </Alert>
        ) : null}
        <DataTable
          ariaLabel={t("title")}
          rows={status.actions}
          getRowKey={(row) => row.tool}
          empty={<Text c="dimmed">{t("noWrites")}</Text>}
          columns={[
            {
              key: "tool",
              header: t("columns.action"),
              render: (row) => row.tool,
            },
            {
              key: "evidence",
              header: t("columns.evidence"),
              render: (row) =>
                t("evidence", {
                  approved: row.approved,
                  needed: thresholds.minApprovals,
                  reversals: row.reversals,
                }),
            },
            {
              key: "status",
              header: t("columns.status"),
              render: (row) =>
                row.blockers.length ? (
                  <Group gap={4}>
                    {row.blockers.map((blocker) => (
                      <Badge key={blocker} variant="light" color="gray">
                        {t(`blockers.${blocker}`)}
                      </Badge>
                    ))}
                  </Group>
                ) : (
                  <Badge variant="light" color={row.grant ? "green" : "blue"}>
                    {t(row.grant ? "unasked" : "eligible")}
                  </Badge>
                ),
            },
            {
              key: "decide",
              header: t("columns.decide"),
              align: "right",
              render: (row) =>
                row.grant ? (
                  <Button
                    size="xs"
                    variant="default"
                    loading={pending}
                    aria-label={t("revokeNamed", { tool: row.tool })}
                    onClick={() =>
                      void act(() =>
                        client.autonomy.revoke(agentID, row.grant!.id),
                      )
                    }
                  >
                    {t("revoke")}
                  </Button>
                ) : isAdmin(user) && !row.blockers.length ? (
                  <Button
                    size="xs"
                    loading={pending}
                    aria-label={t("allowNamed", { tool: row.tool })}
                    onClick={() =>
                      void act(() =>
                        client.autonomy.grant(agentID, { tool: row.tool }),
                      )
                    }
                  >
                    {t("allow")}
                  </Button>
                ) : null,
            },
          ]}
        />
        {status.actions.length ? (
          <Group align="flex-end" gap="sm">
            <Select
              label={t("report.action")}
              data={status.actions.map((row) => row.tool)}
              value={tool}
              onChange={setTool}
            />
            <TextInput
              label={t("report.run")}
              value={runID}
              onChange={(event) => setRunID(event.currentTarget.value)}
            />
            <TextInput
              label={t("report.reason")}
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
            />
            <Button
              variant="default"
              loading={pending}
              disabled={!tool || !runID.trim() || !reason.trim()}
              onClick={() =>
                void act(async () => {
                  await client.autonomy.report(agentID, {
                    tool: tool!,
                    runID: runID.trim(),
                    reason,
                  });
                  setRunID("");
                  setReason("");
                })
              }
            >
              {t("report.send")}
            </Button>
          </Group>
        ) : null}
      </Stack>
    </FormSection>
  );
}
