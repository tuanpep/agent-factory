"use client";

import { NavLink, Select, Stack } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useRunStatusLabel } from "@xone/ui/components/run-status";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { AuditTabs } from "./audit-tabs";
import { RunAuditPanel } from "./run-audit-panel";
import classes from "./runs-page.module.css";

const loadRuns = () => client.run.list();

export function RunsPage() {
  const t = useTranslations("Audit.runs");
  const statusLabel = useRunStatusLabel();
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
