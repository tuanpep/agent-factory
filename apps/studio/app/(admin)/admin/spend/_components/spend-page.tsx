"use client";

import {
  Alert,
  Badge,
  Button,
  Group,
  NumberInput,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import type { Spend } from "@xone/contracts/spend";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";

import { limitOf, withLimit, type Target } from "../_lib/quotas";
import { LimitModal } from "./limit-modal";

type Line = {
  key: string;
  name: string;
  row: Spend.Row;
  /** Absent for a line no limit can be set on. */
  target?: Target;
};

const NO_LIMIT: Spend.Row["limit"] = {};

export function SpendPage() {
  const t = useTranslations("Spend");
  const format = useFormatter();
  const load = useCallback(async () => {
    const [report, settings] = await Promise.all([
      client.spend.get(),
      client.settings.get(),
    ]);
    return { report, settings };
  }, []);
  const resource = useResource("spend", load);
  const action = useAction();
  const [editing, setEditing] = useState<{ name: string; target: Target }>();

  if (!resource.data)
    return (
      <PageContainer variant="full">
        <LoadState
          error={
            resource.error === undefined
              ? undefined
              : errorMessage(resource.error)
          }
          onRetry={resource.reload}
        />
      </PageContainer>
    );

  const { report, settings } = resource.data;
  const quotas = settings.quotas;
  const money = (value: number) =>
    format.number(value, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });

  /** Saves against the settings read with the page, so another admin's change is refused, not overwritten. */
  async function save(next: Settings.Info["quotas"]) {
    const { revision, ...current } = settings;
    const saved = await action.run(() =>
      client.settings.update({ ...current, quotas: next, revision }),
    );
    if (saved) {
      setEditing(undefined);
      resource.reload();
    }
  }

  const perWindow = (values: { daily?: number; monthly?: number }) =>
    [
      values.daily === undefined
        ? []
        : [t("perDay", { value: money(values.daily) })],
      values.monthly === undefined
        ? []
        : [t("perMonth", { value: money(values.monthly) })],
    ].flat();

  const columns: DataTableColumn<Line>[] = [
    {
      key: "name",
      header: t("columns.name"),
      render: (line) => (
        <Text size="sm" fw={600}>
          {line.name}
        </Text>
      ),
    },
    {
      key: "limit",
      header: t("columns.limit"),
      render: ({ row }) => (
        <Stack gap={0}>
          <Text size="sm">
            {perWindow(row.limit).join(" · ") || t("noLimit")}
          </Text>
          {row.own && row.id ? (
            <Text size="xs" c="dimmed">
              {t("own")}
            </Text>
          ) : null}
        </Stack>
      ),
    },
    {
      key: "day",
      header: t("columns.day"),
      align: "right",
      render: ({ row }) => money(row.spent.day),
    },
    {
      key: "month",
      header: t("columns.month"),
      align: "right",
      render: ({ row }) => money(row.spent.month),
    },
    {
      key: "left",
      header: t("columns.left"),
      align: "right",
      render: ({ row }) =>
        perWindow({
          ...(row.remaining.day === undefined
            ? {}
            : { daily: Math.max(0, row.remaining.day) }),
          ...(row.remaining.month === undefined
            ? {}
            : { monthly: Math.max(0, row.remaining.month) }),
        }).join(" · ") || "—",
    },
    {
      key: "status",
      header: t("columns.status"),
      render: ({ row }) =>
        row.status === "ok" ? null : (
          <Badge
            variant="light"
            color={row.status === "over" ? "red" : "yellow"}
          >
            {t(`status.${row.status}`)}
          </Badge>
        ),
    },
    {
      key: "action",
      header: t("columns.action"),
      align: "right",
      render: ({ target, name }) =>
        target ? (
          <Button
            size="xs"
            variant="default"
            aria-label={t("editTitle", { name })}
            onClick={() => setEditing({ name, target })}
          >
            {t("edit")}
          </Button>
        ) : null,
    },
  ];

  const table = (label: string, rows: Line[]) => (
    <DataTable
      ariaLabel={label}
      columns={columns}
      rows={rows}
      getRowKey={(line) => line.key}
      minWidth={840}
      empty={<Text c="dimmed">{t("empty")}</Text>}
    />
  );

  // A default has a limit and no spend of its own.
  const fallback = (kind: "user" | "agent"): Line => ({
    key: kind,
    name: t(kind === "user" ? "everyPerson" : "everyAgent"),
    row: {
      scope: kind,
      limit: quotas[kind] ?? NO_LIMIT,
      spent: { day: 0, month: 0 },
      remaining: {},
      status: "ok",
    },
    target: { kind },
  });

  const company: Line[] = [
    {
      key: "company",
      name: t("company"),
      row: report.company,
      target: { kind: "company" },
    },
  ];
  const teams: Line[] = report.teams.map((row) => ({
    key: row.id ?? "none",
    name: row.name ?? t("noTeam"),
    row,
    ...(row.id ? { target: { kind: "teams" as const, id: row.id } } : {}),
  }));
  const people: Line[] = report.users.map((row) => ({
    key: row.id!,
    name: row.name ?? row.id!,
    row,
    target: { kind: "users", id: row.id! },
  }));
  const agents: Line[] = report.agents.map((row) => ({
    key: row.id!,
    name: row.name ?? row.id!,
    row,
    target: { kind: "agents", id: row.id! },
  }));
  const teamName = new Map(report.teams.map((row) => [row.id, row.name]));
  const inSeveral = report.people.filter((person) => person.teamIDs.length > 1);

  const add = (
    kind: "users" | "agents",
    label: string,
    options: { value: string; label: string }[],
  ) => (
    <Select
      label={label}
      data={options}
      value={null}
      searchable
      onChange={(id) => {
        const found = options.find((option) => option.value === id);
        if (found)
          setEditing({
            name: found.label,
            target: { kind, id: found.value },
          });
      }}
      w={280}
    />
  );

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text size="sm" c="dimmed">
          {t("hint")}
        </Text>
        {action.error && (
          <Alert color="red" role="alert">
            {action.error}
          </Alert>
        )}
        <FormSection title={t("sections.company")}>
          <Stack gap="sm">
            <DataTable
              ariaLabel={t("sections.company")}
              columns={columns.filter(
                (column) => !["day", "month", "left"].includes(column.key),
              )}
              rows={[fallback("user"), fallback("agent")]}
              getRowKey={(line) => line.key}
            />
            {table(t("company"), company)}
            <WarnLevel
              key={report.warnPercent}
              value={report.warnPercent}
              pending={action.pending}
              onSave={(warnPercent) => void save({ ...quotas, warnPercent })}
            />
          </Stack>
        </FormSection>
        <FormSection title={t("sections.teams")} description={t("teamHint")}>
          <Stack gap="sm">
            {table(t("sections.teams"), teams)}
            {inSeveral.map((person) => (
              <Select
                key={person.userID}
                label={t("payingTeam", { name: person.name })}
                data={person.teamIDs.map((id) => ({
                  value: id,
                  label: teamName.get(id) ?? id,
                }))}
                value={person.payingTeamID ?? null}
                allowDeselect={false}
                onChange={(id) =>
                  id &&
                  void save({
                    ...quotas,
                    payingTeams: {
                      ...quotas.payingTeams,
                      [person.userID]: id,
                    },
                  })
                }
                w={280}
              />
            ))}
          </Stack>
        </FormSection>
        <FormSection title={t("sections.agents")} description={t("agentHint")}>
          <Stack gap="sm">
            {table(t("sections.agents"), agents)}
            {add(
              "agents",
              t("addAgent"),
              report.agentNames.map((agent) => ({
                value: agent.id,
                label: agent.name,
              })),
            )}
          </Stack>
        </FormSection>
        <FormSection title={t("sections.people")}>
          <Stack gap="sm">
            {table(t("sections.people"), people)}
            {add(
              "users",
              t("addPerson"),
              report.people.map((person) => ({
                value: person.userID,
                label: person.name,
              })),
            )}
          </Stack>
        </FormSection>
        {report.unowned.month > 0 && (
          <Text size="sm" c="dimmed">
            {t("unowned", { value: money(report.unowned.month) })}
          </Text>
        )}
      </Stack>
      {editing && (
        <LimitModal
          name={editing.name}
          value={limitOf(quotas, editing.target)}
          pending={action.pending}
          onClose={() => setEditing(undefined)}
          onSave={(limit) =>
            void save(withLimit(quotas, editing.target, limit))
          }
        />
      )}
    </PageContainer>
  );
}

function WarnLevel({
  value,
  pending,
  onSave,
}: {
  value: number;
  pending: boolean;
  onSave: (value: number) => void;
}) {
  const t = useTranslations("Spend");
  const [level, setLevel] = useState<number | string>(value);
  return (
    <Group align="flex-end">
      <NumberInput
        label={t("warnAt")}
        description={t("warnHint")}
        value={level}
        onChange={setLevel}
        min={1}
        max={100}
        allowDecimal={false}
        clampBehavior="strict"
        suffix="%"
        w={280}
      />
      <Button
        variant="default"
        loading={pending}
        disabled={level === "" || Number(level) === value}
        onClick={() => onSave(Number(level))}
      >
        {t("save")}
      </Button>
    </Group>
  );
}
