"use client";

import {
  Accordion,
  Anchor,
  Code,
  List,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { RunAudit } from "@xone/contracts/run-audit";
import type { TokenUsage } from "@xone/contracts/token-usage";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { DataTable } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";

import { CopyValue } from "./copy-value";
import { RunFacts } from "./run-facts";
import { RunOutcomeSummary } from "./run-outcome";
import classes from "./runs-page.module.css";

type Props = {
  node: RunAudit.Node;
  /** What a person can do about one run, such as recording what happened to an unconfirmed write. */
  review?: (node: RunAudit.Node) => ReactNode;
  /** Names a delegated run, so its tables are not called the same as its parent's. */
  delegated?: string;
};

/**
 * One run as its audit explains it, with the runs it delegated under it. It shows only what the audit carries: no
 * task, input value, model text, argument or output.
 */
export function RunAuditView({ node, review, delegated }: Props) {
  const t = useTranslations("Audit.runs");
  const caption = (name: string) =>
    delegated ? `${name} · ${delegated}` : name;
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
    missing: () => t("costMissing"),
    pending: () => t("costPending"),
  }[usage.cost]();
  const { initiator, origin, release, input } = node;
  const originID =
    origin && "triggerID" in origin
      ? origin.triggerID
      : origin && "keyID" in origin
        ? origin.keyID
        : undefined;
  const identifier = (value: string, label: string) => (
    <CopyValue value={value} label={label} />
  );

  const measures: [string, ReactNode][] = [
    [t("cost"), cost],
    [t("tokens"), tokens],
    [
      t("latency"),
      node.latencyMs === null ? t("pending") : milliseconds(node.latencyMs),
    ],
    [t("steps"), format.number(node.stepCount)],
    [t("requestedModel"), node.requestedModel],
    [t("models"), node.models.join(", ") || t("noModel")],
  ];
  const technical: [string, ReactNode][] = [
    [t("runID"), identifier(node.runID, t("copy.run"))],
    [
      t("session"),
      node.sessionID
        ? identifier(node.sessionID, t("copy.session"))
        : t("none"),
    ],
    [
      t("initiator"),
      initiator.userID === undefined ? (
        t("notRecorded")
      ) : (
        <>
          {initiator.name}
          {identifier(initiator.userID, t("copy.user"))}
        </>
      ),
    ],
    [
      t("origin"),
      origin ? (
        <>
          {t(`origins.${origin.kind}`, { id: "" }).trim()}
          {originID && identifier(originID, t("copy.origin"))}
        </>
      ) : (
        t("notRecorded")
      ),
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
          {release.digest && identifier(release.digest, t("copy.digest"))}
        </>
      ) : (
        t("notRecorded")
      ),
    ],
  ];

  return (
    <Stack gap="lg">
      <RunOutcomeSummary node={node} />
      {review?.(node)}

      <Part title={t("happened")}>
        {node.actions.length > 0 && (
          <DataTable
            caption={caption(t("actions"))}
            rows={node.actions}
            getRowKey={(row) => `${row.step}:${row.callID}`}
            columns={[
              {
                key: "tool",
                header: t("columns.tool"),
                render: (row) => <Code>{row.tool}</Code>,
              },
              {
                key: "grant",
                header: t("columns.why"),
                render: (row) =>
                  row.grant?.source === "toolbox"
                    ? t("why.toolbox", {
                        name: row.grant.toolbox ?? row.grant.toolboxID ?? "",
                        version: row.grant.version ?? 0,
                      })
                    : row.grant
                      ? t("why.platform")
                      : "—",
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
        {node.approvals.length > 0 && (
          <DataTable
            caption={caption(t("approvals"))}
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
        {node.effects.length > 0 && (
          <DataTable
            caption={caption(t("effects"))}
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
        {node.attempts && (
          <DataTable
            caption={caption(t("attempts"))}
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
        <Section
          title={t("notes")}
          items={node.notes.map((note) =>
            [t(`noteKinds.${note.kind}`), note.code].filter(Boolean).join(": "),
          )}
        />
        <Section title={t("resources")} items={node.resources} />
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
        {node.children.map((child, index) => (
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
            <RunAuditView
              node={child}
              review={review}
              delegated={`${child.agent} ${index + 1}`}
            />
          </FormSection>
        ))}
      </Part>

      <Part title={t("measures")}>
        <RunFacts facts={measures} />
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
        {node.steps.length > 0 && (
          <DataTable
            caption={caption(t("modelSteps"))}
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
      </Part>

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
      <Accordion variant="contained" order={3}>
        <Accordion.Item value="technical">
          <Accordion.Control>{t("technical")}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="md">
              <RunFacts facts={technical} />
              {node.dependencies.length > 0 && (
                <DataTable
                  caption={caption(t("dependencies"))}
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
                      render: (row) => (
                        <>
                          {row.name && <Code>{row.name}</Code>}
                          <CopyValue
                            value={row.id}
                            label={t("copy.dependency", {
                              name: row.name ?? row.id,
                            })}
                          />
                        </>
                      ),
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
                        row.hash ? (
                          <CopyValue
                            value={row.hash}
                            label={t("copy.hash", { name: row.name ?? row.id })}
                          />
                        ) : (
                          "—"
                        ),
                    },
                  ]}
                />
              )}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <Title order={3} size="h5">
        {title}
      </Title>
      {children}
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
