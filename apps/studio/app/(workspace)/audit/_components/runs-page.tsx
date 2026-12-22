"use client";

import {
  Anchor,
  Group,
  NavLink,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import type { Event } from "@xone/contracts/event";
import type { Run } from "@xone/contracts/run";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { EmptyState } from "@/app/_components/empty-state";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { AuditTabs } from "./audit-tabs";
import classes from "./runs-page.module.css";

const loadRuns = () => client.run.list();

export function RunsPage() {
  const t = useTranslations("Audit.runs");
  const statusLabel = useTranslations("Overview.triage.status");
  const format = useFormatter();
  const params = useSearchParams();
  const [status, setStatus] = useState<string | null>(null);
  const resource = useResource("run.list", loadRuns);
  const all = resource.data ?? [];
  const visible = all
    .filter((run) => status === null || run.status === status)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  const selected =
    visible.find((run) => run.id === params.get("run")) ?? visible[0];
  return (
    <Stack gap="lg">
      <PageHeader title={t("title")} />
      <AuditTabs active="runs" />
      <Select
        label={t("status")}
        placeholder={t("any")}
        clearable
        value={status}
        onChange={setStatus}
        data={[...new Set(all.map((run) => run.status))].map((value) => ({
          value,
          label: statusLabel(value),
        }))}
        maw={220}
      />
      {resource.data === undefined ? (
        <LoadState
          error={
            resource.error === undefined
              ? undefined
              : errorMessage(resource.error)
          }
          onRetry={resource.reload}
        />
      ) : !selected ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className={classes.workbench}>
          <nav
            aria-label={t("list")}
            className={`studio-surface ${classes.list}`}
          >
            {visible.map((run) => (
              <NavLink
                key={run.id}
                component={Link}
                href={`/audit/runs?run=${encodeURIComponent(run.id)}`}
                scroll={false}
                active={run.id === selected.id}
                aria-current={run.id === selected.id ? "true" : undefined}
                label={run.agent}
                description={`${statusLabel(run.status)} · ${format.dateTime(new Date(run.createdAt), { dateStyle: "short", timeStyle: "short" })}`}
                className="studio-touch"
              />
            ))}
          </nav>
          <RunTrace key={selected.id} run={selected} />
        </div>
      )}
    </Stack>
  );
}

function RunTrace({ run }: { run: Run.Info }) {
  const t = useTranslations("Audit.runs");
  const statusLabel = useTranslations("Overview.triage.status");
  const format = useFormatter();
  const [events, setEvents] = useState<Event.Info[]>([]);
  const [error, setError] = useState<string>();
  const [settled, setSettled] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void client.run
      .events(run.id, {
        signal: controller.signal,
        onEvent: (event) => {
          if ("seq" in event && !controller.signal.aborted)
            setEvents((previous) => [...previous, event]);
        },
      })
      .then(
        () => {
          if (!controller.signal.aborted) setSettled(true);
        },
        (cause: unknown) => {
          if (!controller.signal.aborted) setError(errorMessage(cause));
        },
      );
    return () => controller.abort();
  }, [run.id, attempt]);

  const end = events.findLast((event) => event.type === "run.finished");
  const metrics = [
    [t("status"), statusLabel(end?.status ?? run.status)],
    [t("steps"), format.number(end?.steps ?? run.steps)],
    [t("tokens"), format.number((end?.usage ?? run.usage).total)],
    [
      t("cost"),
      format.number((end?.usage ?? run.usage).cost, {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 4,
      }),
    ],
  ];
  return (
    <FormSection
      title={run.agent}
      actions={
        <Anchor component={Link} href={`/agents/${run.agentID}`}>
          {t("agent")}
        </Anchor>
      }
    >
      <Text ff="monospace" c="dimmed" size="xs">
        {run.id}
      </Text>
      <SimpleGrid cols={{ base: 2, lg: 4 }}>
        {metrics.map(([label, value]) => (
          <Stack key={label} gap={0}>
            <Text c="dimmed" size="xs">
              {label}
            </Text>
            <Text fw={600}>{value}</Text>
          </Stack>
        ))}
      </SimpleGrid>
      {error !== undefined && (
        <LoadState
          error={error}
          onRetry={() => {
            setEvents([]);
            setError(undefined);
            setSettled(false);
            setAttempt((value) => value + 1);
          }}
        />
      )}
      {events.length === 0 &&
        !error &&
        (settled ? <Text c="dimmed">{t("noEvents")}</Text> : <LoadState />)}
      <ol className={classes.timeline} aria-label={t("trace")}>
        {events.map((event) => (
          <li key={event.seq}>
            <Group gap="sm">
              <Text size="xs" c="dimmed">
                {format.dateTime(new Date(event.time), { timeStyle: "medium" })}
              </Text>
              <Text ff="monospace">{event.type}</Text>
              {(event.type === "tool.called" ||
                event.type === "tool.finished") && (
                <Text ff="monospace">{event.tool}</Text>
              )}
              {event.type === "run.started" && (
                <Text ff="monospace">{event.model}</Text>
              )}
              {event.type === "tool.finished" && (
                <Text size="xs" c={event.isError ? "red" : "dimmed"}>
                  {event.isError && `${statusLabel("failed")} · `}
                  {format.number(event.durationMs, {
                    style: "unit",
                    unit: "millisecond",
                  })}
                </Text>
              )}
            </Group>
          </li>
        ))}
      </ol>
    </FormSection>
  );
}
