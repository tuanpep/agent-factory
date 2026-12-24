"use client";

import { Anchor, Code, List, SimpleGrid, Stack, Text } from "@mantine/core";
import type { RunAudit } from "@xone/contracts/run-audit";
import type { TokenUsage } from "@xone/contracts/token-usage";
import { RunStatus, useRunStatusLabel } from "@xone/ui/components/run-status";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { DataTable } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";

import classes from "./runs-page.module.css";

type Props = {
  node: RunAudit.Node;
  /** What a person can do about one run, such as recording what happened to an unconfirmed write. */
  review?: (node: RunAudit.Node) => ReactNode;
};

/**
 * One run as its audit explains it, with the runs it delegated under it. It shows only what the audit carries: no
 * task, input value, model text, argument or output.
 */
export function RunAuditView({ node, review }: Props) {
  const t = useTranslations("Audit.runs");
  const statusLabel = useRunStatusLabel();
  const format = useFormatter();
  const time = (value: string) =>
    format.dateTime(new Date(value), {
      dateStyle: "short",
      timeStyle: "medium",
    });
  const milliseconds = (value: number) =>
    format.number(value, { style: "unit", unit: "millisecond" });
  const money = (usage: TokenUsage.Info) =>
    format.number(usage.cost, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });
  const { usage } = node;
  const tokens = {
    recorded: () => format.number(usage.total.total),
    partial: () => t("incomplete", { value: format.number(usage.total.total) }),
    missing: () => t("notRecorded"),
    pending: () => t("pending"),
  }[usage.tokens]();
  const cost = {
    estimated: () => t("estimated", { value: money(usage.total) }),
    partial: () => t("incomplete", { value: money(usage.total) }),
    unpriced: () => t("unpriced"),
    missing: () => t("notRecorded"),
    pending: () => t("pending"),
  }[usage.cost]();
  const { initiator, origin, release, input } = node;
  const waiting = node.approvals.find((item) => item.status === "pending");

  const facts: [string, ReactNode][] = [
    [t("runStatus"), statusLabel(node.status)],
    [t("steps"), format.number(node.stepCount)],
    [
      t("latency"),
      node.latencyMs === null ? t("pending") : milliseconds(node.latencyMs),
    ],
    [t("tokens"), tokens],
    [t("cost"), cost],
    [
      t("initiator"),
      initiator.userID === undefined
        ? t("notRecorded")
        : initiator.name === undefined
          ? initiator.userID
          : t("userAndName", { name: initiator.name, id: initiator.userID }),
    ],
    [
      t("origin"),
      origin
        ? t(`origins.${origin.kind}`, {
            id:
              "triggerID" in origin
                ? origin.triggerID
                : "keyID" in origin
                  ? origin.keyID
                  : "",
          })
        : t("notRecorded"),
    ],
    [
      t("input"),
      <>
        {t("inputSummary", {
          characters: input.taskCharacters,
          fields: input.fields.join(", ") || t("none"),
        })}
        {input.hiddenFields > 0 &&
          ` ${t("inputHidden", { count: input.hiddenFields })}`}
      </>,
    ],
    [
      t("release"),
      release.target ? (
        <>
          {release.target.kind === "draft"
            ? t("releaseDraft", { revision: release.target.revision })
            : t("releaseVersion", { version: release.target.version })}
          {release.digest && (
            <Text size="xs" ff="monospace">
              {t("releaseDigest", { digest: release.digest })}
            </Text>
          )}
        </>
      ) : (
        t("notRecorded")
      ),
    ],
    [t("requestedModel"), node.requestedModel],
    [t("models"), node.models.join(", ") || t("noModel")],
    [t("session"), node.sessionID ?? t("none")],
    [
      t("result"),
      <>
        {node.outcome.answered ? t("answered") : t("notAnswered")}
        {node.outcome.structuredResult && ` · ${t("structured")}`}
      </>,
    ],
  ];

  return (
    <Stack gap="md">
      <Text ff="monospace" c="dimmed" size="xs">
        {node.runID}
      </Text>
      <RunStatus
        status={node.status}
        stopReason={node.stopReason}
        waiting={waiting?.kind}
      />
      <SimpleGrid component="dl" cols={{ base: 1, sm: 2, lg: 3 }} m={0}>
        {facts.map(([label, value]) => (
          <div key={label}>
            <Text component="dt" c="dimmed" size="xs">
              {label}
            </Text>
            <Text
              component="dd"
              size="sm"
              fw={600}
              m={0}
              className={classes.fact}
            >
              {value}
            </Text>
          </div>
        ))}
      </SimpleGrid>
      {node.children.length > 0 && usage.tokens !== "pending" && (
        <Text size="xs" c="dimmed">
          {t("ownUsage", {
            value: `${format.number(usage.own.total)} ${t("tokens")}, ${money(usage.own)}`,
          })}
        </Text>
      )}
      {usage.unreportedAttempts !== undefined && (
        <Text size="xs" c="dimmed">
          {t("unreported", { count: usage.unreportedAttempts })}
        </Text>
      )}
      <RunWarnings warnings={node.outcome.warnings} />
      {review?.(node)}

      {node.actions.length > 0 && (
        <DataTable
          caption={t("actions")}
          rows={node.actions}
          getRowKey={(row) => `${row.step}:${row.callID}`}
          columns={[
            {
              key: "tool",
              header: t("columns.tool"),
              render: (row) => <Code>{row.tool}</Code>,
            },
            {
              key: "state",
              header: t("columns.state"),
              render: (row) => t(`actionStates.${row.state}`),
            },
            {
              key: "approval",
              header: t("columns.approval"),
              render: (row) =>
                row.approval ? t(`permissions.${row.approval}`) : "—",
            },
            {
              key: "effect",
              header: t("columns.effect"),
              render: (row) =>
                row.effect ? t(`effectKinds.${row.effect}`) : "—",
            },
            {
              key: "resources",
              header: t("columns.resources"),
              render: (row) => row.resources.join(", ") || "—",
            },
            {
              key: "duration",
              header: t("columns.duration"),
              render: (row) =>
                row.durationMs === undefined
                  ? "—"
                  : milliseconds(row.durationMs),
            },
          ]}
        />
      )}
      {node.effects.length > 0 && (
        <DataTable
          caption={t("effects")}
          rows={node.effects}
          getRowKey={(row) => row.id}
          columns={[
            {
              key: "id",
              header: t("columns.id"),
              render: (row) => <Code>{row.id}</Code>,
            },
            {
              key: "tool",
              header: t("columns.tool"),
              render: (row) => <Code>{row.tool}</Code>,
            },
            {
              key: "state",
              header: t("columns.state"),
              render: (row) => t(`writeStates.${row.state}`),
            },
            {
              key: "finding",
              header: t("columns.finding"),
              render: (row) =>
                row.reconciliation
                  ? [
                      t(`findings.${row.reconciliation.outcome}`),
                      row.reconciliation.reference,
                    ]
                      .filter(Boolean)
                      .join(": ")
                  : "—",
            },
          ]}
        />
      )}
      {node.approvals.length > 0 && (
        <DataTable
          caption={t("approvals")}
          rows={node.approvals}
          getRowKey={(row) => row.requestID}
          columns={[
            {
              key: "kind",
              header: t("columns.kind"),
              render: (row) => t(`waitKinds.${row.kind}`),
            },
            {
              key: "tool",
              header: t("columns.tool"),
              render: (row) => <Code>{row.tool}</Code>,
            },
            {
              key: "decision",
              header: t("columns.decision"),
              render: (row) =>
                [t(`waitStatuses.${row.status}`), row.action]
                  .filter(Boolean)
                  .join(": "),
            },
            {
              key: "decidedBy",
              header: t("columns.decidedBy"),
              render: (row) => row.decidedBy ?? "—",
            },
            {
              key: "time",
              header: t("columns.time"),
              render: (row) => time(row.decidedAt ?? row.askedAt),
            },
          ]}
        />
      )}
      {node.steps.length > 0 && (
        <DataTable
          caption={t("modelSteps")}
          rows={node.steps}
          getRowKey={(row, index) => `${row.step}:${index}`}
          columns={[
            {
              key: "step",
              header: t("columns.step"),
              render: (row) => format.number(row.step),
            },
            {
              key: "model",
              header: t("columns.model"),
              render: (row) => row.model ?? t("notRecorded"),
            },
            {
              key: "tokens",
              header: t("columns.tokens"),
              render: (row) =>
                row.usage ? format.number(row.usage.total) : t("notRecorded"),
            },
            {
              key: "finish",
              header: t("columns.finish"),
              render: (row) => row.finishReason ?? "—",
            },
          ]}
        />
      )}
      {node.attempts && (
        <DataTable
          caption={t("attempts")}
          rows={node.attempts}
          getRowKey={(row, index) => `${row.step}:${index}`}
          columns={[
            {
              key: "step",
              header: t("columns.step"),
              render: (row) => format.number(row.step),
            },
            {
              key: "model",
              header: t("columns.model"),
              render: (row) => row.model ?? t("notRecorded"),
            },
            {
              key: "reason",
              header: t("columns.reason"),
              render: (row) => row.reason,
            },
            {
              key: "billing",
              header: t("columns.billing"),
              render: (row) => t(`billing.${row.billing}`),
            },
          ]}
        />
      )}
      {node.dependencies.length > 0 && (
        <DataTable
          caption={t("dependencies")}
          rows={node.dependencies}
          getRowKey={(row, index) => `${row.kind}:${row.id}:${index}`}
          columns={[
            {
              key: "kind",
              header: t("columns.kind"),
              render: (row) => t(`dependencyKinds.${row.kind}`),
            },
            {
              key: "name",
              header: t("columns.name"),
              render: (row) => <Code>{row.name ?? row.id}</Code>,
            },
            {
              key: "version",
              header: t("columns.version"),
              render: (row) => row.version ?? "—",
            },
            {
              key: "hash",
              header: t("columns.hash"),
              render: (row) =>
                row.hash ? <Code>{row.hash.slice(0, 12)}</Code> : "—",
            },
          ]}
        />
      )}
      <Section title={t("resources")} items={node.resources} />
      <Section
        title={t("notes")}
        items={node.notes.map((note) =>
          [t(`noteKinds.${note.kind}`), note.code].filter(Boolean).join(": "),
        )}
      />
      <Stack gap={4} role="group" aria-label={t("quality")}>
        <Text size="sm" fw={600}>
          {t("quality")}
        </Text>
        {node.quality.scores.length + node.quality.evaluations.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noScore")}
          </Text>
        ) : (
          <List size="sm">
            {node.quality.scores.map((score) => (
              <List.Item key={score.id}>
                {t("score", {
                  scorer: score.scorerID,
                  value: format.number(score.value),
                })}
              </List.Item>
            ))}
            {node.quality.evaluations.map((record) => (
              <List.Item key={record.id}>
                {t("evaluation", {
                  policy: record.policyID,
                  status: t(`evaluationStatuses.${record.status}`),
                })}
                {record.value !== undefined &&
                  ` · ${format.number(record.value)}`}
                {record.passed !== undefined &&
                  ` · ${t(record.passed ? "passed" : "failed")}`}
                {record.unavailable && ` · ${record.unavailable}`}
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
      <Text size="sm" fw={600}>
        {t("trace")}
      </Text>
      {node.events.length === 0 && <Text c="dimmed">{t("noEvents")}</Text>}
      <ol className={classes.timeline} aria-label={t("trace")}>
        {node.events.map((event) => (
          <li key={event.seq}>
            <Text size="xs" c="dimmed" span mr="sm">
              {time(event.time)}
            </Text>
            <Text ff="monospace" size="sm" span mr="sm">
              {event.type}
            </Text>
            {event.tool && (
              <Text ff="monospace" size="sm" span>
                {event.tool}
              </Text>
            )}
          </li>
        ))}
      </ol>

      {node.children.map((child) => (
        <FormSection
          key={child.runID}
          title={t("delegated", { agent: child.agent })}
          surface={false}
          actions={
            <Anchor
              component={Link}
              href={`/audit/runs?run=${encodeURIComponent(child.runID)}`}
            >
              {t("openRun")}
            </Anchor>
          }
        >
          <RunAuditView node={child} review={review} />
        </FormSection>
      ))}
    </Stack>
  );
}

function Section({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <Stack gap={4} role="group" aria-label={title}>
      <Text size="sm" fw={600}>
        {title}
      </Text>
      <List size="sm" className={classes.fact}>
        {items.map((item, index) => (
          <List.Item key={index}>{item}</List.Item>
        ))}
      </List>
    </Stack>
  );
}
