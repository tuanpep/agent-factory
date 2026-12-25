"use client";

import { Button, NavLink, Select, Stack, Text } from "@mantine/core";
import { Run } from "@xone/contracts/run";
import { PageHeader } from "@xone/ui/components/page-header";
import { useRunStatusLabel } from "@xone/ui/components/run-status";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";
import { RunAuditPanel } from "./run-audit-panel";
import classes from "./runs-page.module.css";

const STATUSES = ["running", ...Run.Status.options] as const;
type Status = (typeof STATUSES)[number];

export function RunsPage() {
  const t = useTranslations("Audit.runs");
  const statusLabel = useRunStatusLabel();
  const format = useFormatter();
  const params = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const loadRuns = useCallback(
    () => client.run.list(status ? { status } : {}),
    [status],
  );
  const resource = useResource(`run.list:${status ?? "any"}`, loadRuns);
  // Pages after the first belong to the status they were loaded under.
  const [older, setOlder] = useState<Run.Page & { status: Status | null }>();
  const more = older?.status === status ? older : undefined;
  const paging = useAction();
  const visible = [...(resource.data?.items ?? []), ...(more?.items ?? [])];
  const cursor = more ? more.nextCursor : resource.data?.nextCursor;
  async function loadOlder(from: string) {
    const loaded = await paging.run(() =>
      client.run.list({ ...(status ? { status } : {}), cursor: from }),
    );
    if (!loaded) return;
    setOlder({
      status,
      items: [...(more?.items ?? []), ...loaded.value.items],
      nextCursor: loaded.value.nextCursor,
    });
  }
  // A linked run may be older than the pages loaded.
  const wanted = params.get("run");
  const listed = visible.find((run) => run.id === wanted);
  const missing = wanted && resource.data && !listed ? wanted : null;
  const linked = useResource(
    missing ? `run.get:${missing}` : "run.get:none",
    () => (missing ? client.run.get(missing) : Promise.resolve(null)),
  );
  const found =
    missing && (status === null || linked.data?.status === status)
      ? linked.data
      : undefined;
  const selected = listed ?? found ?? visible[0];
  return (
    <Stack gap="lg">
      <PageHeader title={t("title")} />
      <Select
        label={t("status")}
        placeholder={t("any")}
        clearable
        value={status}
        onChange={(value) => setStatus(value as Status | null)}
        data={STATUSES.map((value) => ({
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
            {cursor && (
              <Button
                variant="subtle"
                fullWidth
                className="studio-touch"
                loading={paging.pending}
                onClick={() => void loadOlder(cursor)}
              >
                {t("older")}
              </Button>
            )}
            {paging.error && (
              <Text c="red" size="sm" role="alert" px="sm">
                {paging.error}
              </Text>
            )}
          </nav>
          <RunAuditPanel
            key={selected.id}
            runID={selected.id}
            agentID={selected.agentID}
            agent={selected.agent}
          />
        </div>
      )}
    </Stack>
  );
}
