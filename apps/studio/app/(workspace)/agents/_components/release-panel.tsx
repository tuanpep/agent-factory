"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  NativeSelect,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { AgentRelease } from "@xone/contracts/agent-release";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { errorMessage } from "@/app/_lib/errors";
import type { Maintainer } from "@/app/_lib/maintainers";
import { useAction, useResource } from "@/app/_lib/use-request";
import { useUserNames } from "@/app/_lib/use-user-names";
import { formatHistoryDate } from "../_lib/history";

const signed = (value: number, digits: number) =>
  `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;

/** Compares a candidate with what a label points to, promotes on that evidence and restores the previous release. */
export function AgentReleasePanel({
  agentID,
  versions,
  labels,
  readOnly = false,
  canCompare = true,
  onMoved,
  maintainers,
}: {
  agentID: string;
  versions: readonly AgentSpec.VersionSummary[];
  labels: Record<string, number>;
  readOnly?: boolean;
  /** Running a comparison is admin-only on the server. */
  canCompare?: boolean;
  onMoved: () => Promise<void>;
  maintainers?: readonly Maintainer[];
}) {
  const t = useTranslations("Agents.release");
  const locale = useLocale();
  // Comparing is admin-only, so the same flag says whether accounts may be listed.
  const nameOf = useUserNames(canCompare, maintainers);
  // A label moved elsewhere on the page changes what is stored here too.
  const moved = JSON.stringify(labels);
  const loadPolicy = useCallback(
    () => client.agent.releasePolicy(agentID),
    [agentID],
  );
  const loadReports = useCallback(
    () => client.agent.releaseReports(agentID),
    [agentID],
  );
  const loadHistory = useCallback(
    () => client.agent.releaseHistory(agentID),
    [agentID],
  );
  const policy = useResource(`agent:${agentID}:release-policy`, loadPolicy);
  const reports = useResource(`agent:${agentID}:release-reports`, loadReports);
  const history = useResource(
    `agent:${agentID}:release-history:${moved}`,
    loadHistory,
  );
  const action = useAction();
  const [label, setLabel] = useState("production");
  const [candidate, setCandidate] = useState<string>();
  const [model, setModel] = useState<"scripted" | "agent">("scripted");
  const [error, setError] = useState<string>();
  const selected = candidate ?? String(versions.at(-1)?.version ?? "");
  const report = reports.data?.[0];
  const [reviewed, setReviewed] = useState<string>();
  const exported = reviewed ?? String(versions.at(-1)?.version ?? "");
  const movements = history.data ?? [];
  const last = movements.filter((entry) => entry.label === label.trim()).at(-1);
  const restorable =
    last && !last.restored && last.previousVersion !== null ? last : undefined;

  async function perform(task: () => Promise<unknown>) {
    setError(undefined);
    const done = await action.runDetailed(task);
    reports.reload();
    history.reload();
    if ("failure" in done) setError(errorMessage(done.failure));
    await onMoved();
  }

  /** The server's facts for one version, saved as a file. */
  async function exportEvidence() {
    setError(undefined);
    const done = await action.runDetailed(() =>
      client.agent.evidence(agentID, Number(exported)),
    );
    if ("failure" in done) return setError(errorMessage(done.failure));
    downloadBlob(
      new Blob([JSON.stringify(done.value, null, 2)], {
        type: "application/json",
      }),
      `evidence-${agentID}-v${exported}.json`,
    );
  }

  const status = (side: AgentRelease.Side | undefined) =>
    side ? t(`status.${side.status}`) : t("none");

  const caseColumns: DataTableColumn<AgentRelease.CaseComparison>[] = [
    {
      key: "case",
      header: t("columns.case"),
      render: (row) => (
        <Stack gap={2}>
          <Group gap="xs">
            <Text size="sm">{row.name || row.caseID}</Text>
            {row.critical && (
              <Badge size="xs" variant="light">
                {t("critical")}
              </Badge>
            )}
          </Group>
          {row.candidate?.failures.map((failure, index) => (
            <Text key={index} size="xs" c="dimmed">
              {failure}
            </Text>
          ))}
        </Stack>
      ),
    },
    {
      key: "baseline",
      header: t("columns.baseline"),
      render: (row) => <Text size="sm">{status(row.baseline)}</Text>,
    },
    {
      key: "candidate",
      header: t("columns.candidate"),
      render: (row) => <Text size="sm">{status(row.candidate)}</Text>,
    },
    {
      key: "outcome",
      header: t("columns.outcome"),
      render: (row) => (
        <Badge
          variant="light"
          color={
            row.outcome === "passed" || row.outcome === "fixed"
              ? "green"
              : row.outcome === "missing"
                ? "yellow"
                : "red"
          }
        >
          {t(`outcome.${row.outcome}`)}
        </Badge>
      ),
    },
    {
      key: "cost",
      header: t("columns.cost"),
      render: (row) => (
        <Text size="sm">
          {row.costDelta === undefined
            ? t("unknown")
            : `$${signed(row.costDelta, 4)}`}
        </Text>
      ),
    },
    {
      key: "latency",
      header: t("columns.latency"),
      render: (row) => (
        <Text size="sm">
          {row.latencyDeltaMs === undefined
            ? t("unknown")
            : t("milliseconds", { value: signed(row.latencyDeltaMs, 0) })}
        </Text>
      ),
    },
  ];

  const historyColumns: DataTableColumn<AgentRelease.Movement>[] = [
    {
      key: "label",
      header: t("columns.label"),
      render: (row) => <Text size="sm">{row.label}</Text>,
    },
    {
      key: "change",
      header: t("columns.change"),
      render: (row) => (
        <Group gap="xs">
          <Text size="sm">
            {row.previousVersion === null
              ? t("first", { version: row.version })
              : t("change", { from: row.previousVersion, to: row.version })}
          </Text>
          {row.restored && (
            <Badge size="xs" variant="light">
              {t("restored")}
            </Badge>
          )}
        </Group>
      ),
    },
    {
      key: "actor",
      header: t("columns.actor"),
      render: (row) => <Text size="sm">{nameOf(row.actor)}</Text>,
    },
    {
      key: "report",
      header: t("columns.report"),
      render: (row) => (
        <Text size="xs" ff="monospace" style={{ wordBreak: "break-all" }}>
          {row.reportID ?? t("none")}
        </Text>
      ),
    },
    {
      key: "createdAt",
      header: t("columns.createdAt"),
      render: (row) => (
        <Text size="xs" c="dimmed">
          <time dateTime={row.createdAt}>
            {formatHistoryDate(row.createdAt, locale)}
          </time>
        </Text>
      ),
    },
  ];

  const failure = reports.error ?? history.error ?? policy.error;

  return (
    <FormSection
      id="versions-release"
      title={t("title")}
      description={t("description")}
    >
      <Stack gap="sm">
        {policy.data && (
          <Text size="sm" c="dimmed">
            {policy.data.policy
              ? t("guarded", { labels: policy.data.policy.labels.join(", ") })
              : t("unguarded")}
          </Text>
        )}
        {versions.length > 0 && (
          <Group gap="sm" align="flex-end">
            <NativeSelect
              label={t("evidenceVersion")}
              data={[...versions].reverse().map((entry) => ({
                value: String(entry.version),
                label: t("versionLabel", { version: entry.version }),
              }))}
              value={exported}
              onChange={(event) => setReviewed(event.currentTarget.value)}
              disabled={action.pending}
            />
            <Button
              type="button"
              variant="default"
              loading={action.pending}
              onClick={() => void exportEvidence()}
            >
              {t("exportEvidence")}
            </Button>
          </Group>
        )}
        {!readOnly && (
          <>
            <Group grow align="flex-end">
              <TextInput
                label={t("label")}
                value={label}
                onChange={(event) => setLabel(event.currentTarget.value)}
                disabled={action.pending}
              />
              <NativeSelect
                label={t("candidate")}
                data={[...versions].reverse().map((entry) => ({
                  value: String(entry.version),
                  label: t("versionLabel", { version: entry.version }),
                }))}
                value={selected}
                onChange={(event) => setCandidate(event.currentTarget.value)}
                disabled={action.pending}
              />
              <NativeSelect
                label={t("model")}
                data={[
                  { value: "scripted", label: t("models.scripted") },
                  { value: "agent", label: t("models.agent") },
                ]}
                value={model}
                onChange={(event) =>
                  setModel(event.currentTarget.value as "scripted" | "agent")
                }
                disabled={action.pending}
              />
            </Group>
            <Group gap="sm">
              {canCompare && (
                <Button
                  type="button"
                  loading={action.pending}
                  disabled={selected === "" || label.trim() === ""}
                  onClick={() =>
                    void perform(() =>
                      client.agent.compareReleases(agentID, {
                        version: Number(selected),
                        label: label.trim(),
                        model,
                      }),
                    )
                  }
                >
                  {t("compare")}
                </Button>
              )}
              {restorable && (
                <Button
                  type="button"
                  variant="default"
                  loading={action.pending}
                  onClick={() =>
                    void perform(() =>
                      client.agent.promote(agentID, restorable.label, {
                        version: restorable.previousVersion!,
                        expectedVersion: restorable.version,
                        expectedRevision: restorable.revision,
                        reason: t("restoreReason", {
                          version: restorable.previousVersion!,
                        }),
                      }),
                    )
                  }
                >
                  {t("restore", { version: restorable.previousVersion! })}
                </Button>
              )}
            </Group>
          </>
        )}
        {(error !== undefined || failure !== undefined) && (
          <Alert color="red" role="alert">
            <Text size="sm">{error ?? errorMessage(failure)}</Text>
          </Alert>
        )}
        {report && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {report.baseline
                ? t("reportTitle", {
                    label: report.label,
                    from: report.baseline.version,
                    to: report.candidate.version,
                  })
                : t("reportFirst", {
                    label: report.label,
                    to: report.candidate.version,
                  })}
            </Text>
            <Group gap="xs">
              <Badge variant="light">
                {t("summary.regressions", {
                  count: report.summary.regressions,
                })}
              </Badge>
              <Badge variant="light">
                {t("summary.missing", { count: report.summary.missing })}
              </Badge>
              <Badge variant="light">
                {t("summary.failedCritical", {
                  count: report.summary.failedCritical,
                })}
              </Badge>
              {report.summary.costDelta !== undefined && (
                <Badge variant="light">
                  {t("summary.cost", {
                    value: signed(report.summary.costDelta, 4),
                  })}
                </Badge>
              )}
              {report.summary.latencyDeltaMs !== undefined && (
                <Badge variant="light">
                  {t("summary.latency", {
                    value: signed(report.summary.latencyDeltaMs, 0),
                  })}
                </Badge>
              )}
            </Group>
            {report.blockers.length > 0 && (
              <Alert color="red" title={t("blocked")}>
                {report.blockers.map((blocker) => (
                  <Text key={blocker} size="sm">
                    {blocker}
                  </Text>
                ))}
              </Alert>
            )}
            <DataTable
              caption={t("casesCaption")}
              columns={caseColumns}
              rows={report.cases}
              getRowKey={(row) => row.caseID}
              minWidth={720}
              empty={
                <Text size="sm" c="dimmed">
                  {t("noCases")}
                </Text>
              }
            />
            {!readOnly && (
              <Group gap="sm">
                <Button
                  type="button"
                  loading={action.pending}
                  disabled={
                    report.blockers.length > 0 ||
                    labels[report.label] === report.candidate.version
                  }
                  onClick={() =>
                    void perform(() =>
                      client.agent.promote(agentID, report.label, {
                        version: report.candidate.version,
                        expectedVersion: report.baseline?.version ?? null,
                        expectedRevision: report.revision,
                        reportID: report.id,
                      }),
                    )
                  }
                >
                  {t("promote", {
                    version: report.candidate.version,
                    label: report.label,
                  })}
                </Button>
              </Group>
            )}
          </Stack>
        )}
        {movements.length > 0 && (
          <DataTable
            caption={t("historyCaption")}
            columns={historyColumns}
            rows={[...movements].reverse()}
            getRowKey={(row) => `${row.label}:${row.revision}`}
            minWidth={720}
          />
        )}
      </Stack>
    </FormSection>
  );
}
