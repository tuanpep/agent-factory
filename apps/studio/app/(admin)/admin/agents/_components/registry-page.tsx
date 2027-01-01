"use client";

import {
  ActionIcon,
  Badge,
  Button,
  Checkbox,
  Group,
  Menu,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Alert,
} from "@mantine/core";
import type { AgentRegistry } from "@xone/contracts/agent-registry";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconDots, IconFileDownload } from "@tabler/icons-react";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { errorMessage } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";

import { csv, FILTERS, PAGE_SIZE, select } from "../_lib/registry";

type Change =
  "pause" | "resume" | "suspend" | "lift" | "owner" | "handover" | "shutdown";

const STATE_COLORS: Record<string, string> = {
  active: "green",
  paused: "yellow",
  suspended: "red",
  offboarded: "gray",
};

export function RegistryPage() {
  const t = useTranslations("AgentRegistry");
  const format = useFormatter();
  const load = useCallback(() => client.agent.registry(), []);
  const resource = useResource("agent.registry", load);
  const loadPeople = useCallback(() => client.agent.recordPeople(), []);
  const people = useResource("agent.recordPeople", loadPeople);
  const action = useAction();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<AgentRegistry.Filter[]>([]);
  const [page, setPage] = useState(1);
  const [changing, setChanging] = useState<{
    change: Change;
    row: AgentRegistry.Row;
  }>();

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

  const report = resource.data;
  const now = new Date(report.generatedAt);
  const shown = select(report.items, search, filters, now);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const date = (value: string | null) =>
    value === null
      ? t("never")
      : format.dateTime(new Date(value), { dateStyle: "medium" });

  async function apply(run: () => Promise<unknown>) {
    const done = await action.run(run);
    resource.reload();
    if (done) setChanging(undefined);
  }

  const toggle = (
    row: AgentRegistry.Row,
    endpoint: "mcp" | "a2a",
    on: boolean,
  ) =>
    void apply(() =>
      client.agent.exposureRecord(row.agentID, {
        [endpoint]: on,
        expectedRevision: row.revision,
      }),
    );

  const columns: DataTableColumn<AgentRegistry.Row>[] = [
    {
      key: "name",
      header: t("columns.name"),
      render: (row) =>
        // Someone else's personal agent cannot be opened from here.
        row.scope === "personal" ? (
          <Text size="sm" fw={600}>
            {row.name}
          </Text>
        ) : (
          <Text
            size="sm"
            fw={600}
            component={Link}
            href={`/agents/${row.agentID}`}
          >
            {row.name}
          </Text>
        ),
    },
    {
      key: "owner",
      header: t("columns.owner"),
      render: (row) => (
        <Stack gap={2}>
          <Text size="sm">{row.ownerName ?? row.ownerID ?? t("noOwner")}</Text>
          {row.ownerDisabled && (
            <Badge color="red" size="xs" variant="light">
              {t("ownerDisabled")}
            </Badge>
          )}
          {row.handOverAt && (
            <Text size="xs" c="dimmed">
              {t("handOver", {
                name: row.successorName ?? "",
                date: date(row.handOverAt),
              })}
            </Text>
          )}
          {row.ownerID !== null && row.ownerConfirmedAt === null && (
            <Badge color="yellow" size="xs" variant="light">
              {t("unconfirmed")}
            </Badge>
          )}
        </Stack>
      ),
    },
    {
      key: "scope",
      header: t("columns.scope"),
      render: (row) => <Text size="sm">{t(`scopes.${row.scope}`)}</Text>,
    },
    {
      key: "state",
      header: t("columns.state"),
      render: (row) => (
        <Badge color={STATE_COLORS[row.state] ?? "blue"} variant="light">
          {t(`states.${row.state}`)}
        </Badge>
      ),
    },
    {
      key: "tier",
      header: t("columns.tier"),
      render: (row) => (
        <Text size="sm">
          {row.tier === null ? t("noTier") : t(`tiers.${row.tier}`)}
        </Text>
      ),
    },
    {
      key: "lastUsed",
      header: t("columns.lastUsed"),
      render: (row) => <Text size="sm">{date(row.lastUsedAt)}</Text>,
    },
    {
      key: "spend",
      header: t("columns.spend"),
      align: "right",
      render: (row) => (
        <Text size="sm">
          {format.number(row.spendMonth, {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 4,
          })}
        </Text>
      ),
    },
    {
      key: "review",
      header: t("columns.review"),
      render: (row) => (
        <Text size="sm">
          {row.reviewDue === null ? t("notSet") : date(row.reviewDue)}
        </Text>
      ),
    },
    {
      key: "reach",
      header: t("columns.reach"),
      render: (row) => (
        <Stack gap={4}>
          <Group gap={4}>
            {[
              ...(row.published ? ["chat" as const] : []),
              ...(row.schedules ? ["schedules" as const] : []),
              ...(row.keys ? ["keys" as const] : []),
              ...(row.channels ? ["channels" as const] : []),
            ].map((item) => (
              <Badge key={item} size="xs" variant="default">
                {t(`reach.${item}`)}
              </Badge>
            ))}
            {!row.published && (
              <Text size="xs" c="dimmed">
                {t("notPublished")}
              </Text>
            )}
          </Group>
          {(["mcp", "a2a"] as const).map((endpoint) => (
            <Switch
              key={endpoint}
              size="xs"
              label={t(
                report.endpoints[endpoint]
                  ? `reach.${endpoint}`
                  : `reach.${endpoint}Off`,
              )}
              aria-label={t(`switch.${endpoint}`, { name: row.name })}
              checked={row[endpoint]}
              disabled={action.pending}
              onChange={(event) =>
                toggle(row, endpoint, event.currentTarget.checked)
              }
            />
          ))}
        </Stack>
      ),
    },
    {
      key: "actions",
      header: t("columns.actions"),
      render: (row) => {
        // A personal agent stays with its owner, so an admin may only suspend it or lift that.
        const personal = row.scope === "personal";
        const changes: Change[] = (
          [
            ...(["configuring", "probation", "active"].includes(row.state)
              ? ["pause" as const, "suspend" as const]
              : []),
            ...(row.state === "paused"
              ? ["resume" as const, "suspend" as const]
              : []),
            ...(row.state === "suspended" ? ["lift" as const] : []),
            "owner",
            ...(row.state === "offboarded"
              ? []
              : ["handover" as const, "shutdown" as const]),
          ] as Change[]
        ).filter(
          (change) => !personal || change === "suspend" || change === "lift",
        );
        return (
          <Menu withinPortal position="bottom-end">
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                aria-label={t("actionsFor", { name: row.name })}
              >
                <IconDots size={16} aria-hidden />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {changes.map((change) => (
                <Menu.Item
                  key={change}
                  onClick={() => setChanging({ change, row })}
                >
                  {t(`changes.${change}`)}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        );
      },
    },
  ];

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text size="sm" c="dimmed">
          {t("description")}
        </Text>
        {action.error && !changing && (
          <Alert color="red" role="alert">
            {action.error}
          </Alert>
        )}
        <Group justify="space-between" align="flex-end">
          <TextInput
            label={t("search")}
            value={search}
            onChange={(event) => {
              setSearch(event.currentTarget.value);
              setPage(1);
            }}
            w={280}
          />
          <Button
            variant="default"
            leftSection={<IconFileDownload size={16} aria-hidden />}
            onClick={() =>
              downloadBlob(
                new Blob([csv(shown)], { type: "text/csv;charset=utf-8" }),
                "agents.csv",
              )
            }
          >
            {t("export")}
          </Button>
        </Group>
        <Checkbox.Group
          label={t("filtersLabel")}
          value={filters}
          onChange={(value) => {
            setFilters(value as AgentRegistry.Filter[]);
            setPage(1);
          }}
        >
          <Group gap="md" mt={4}>
            {FILTERS.map((filter) => (
              <Checkbox
                key={filter}
                value={filter}
                label={t(`filters.${filter}`)}
              />
            ))}
          </Group>
        </Checkbox.Group>
        <Text size="sm" c="dimmed" role="status">
          {t("count", { number: shown.length, total: report.items.length })}
        </Text>
        <DataTable
          ariaLabel={t("title")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.agentID}
          minWidth={1200}
          pagination={{ page: current, pages, onChange: setPage }}
        />
      </Stack>
      {changing && (
        <ChangeModal
          change={changing.change}
          row={changing.row}
          people={people.data ?? []}
          agents={report.items.filter(
            (item) =>
              item.agentID !== changing.row.agentID &&
              item.scope !== "personal" &&
              ["configuring", "probation", "active"].includes(item.state),
          )}
          pending={action.pending}
          error={action.error}
          onClose={() => setChanging(undefined)}
          onSubmit={(value, extra) => {
            const { change, row } = changing;
            const expectedRevision = row.revision;
            void apply(() => {
              if (change === "owner")
                return client.agent.updateRecord(row.agentID, {
                  ownerID: value,
                  expectedRevision,
                });
              if (change === "handover")
                return client.agent.handOverRecord(row.agentID, {
                  successorID: value,
                  // The start of that day where the admin is.
                  at: new Date(`${extra}T00:00:00`).toISOString(),
                  expectedRevision,
                });
              const input = { reason: value, expectedRevision };
              if (change === "shutdown")
                return client.agent.shutdownRecord(row.agentID, {
                  ...input,
                  ...(extra ? { successorAgentID: extra } : {}),
                });
              if (change === "pause")
                return client.agent.pauseRecord(row.agentID, input);
              if (change === "resume")
                return client.agent.resumeRecord(row.agentID, input);
              if (change === "suspend")
                return client.agent.suspendRecord(row.agentID, input);
              return client.agent.liftRecord(row.agentID, input);
            });
          }}
        />
      )}
    </PageContainer>
  );
}

/** Asks for the new owner, the successor and date, or the reason of a status change. */
function ChangeModal({
  change,
  row,
  people,
  agents,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  change: Change;
  row: AgentRegistry.Row;
  people: { id: string; name: string }[];
  /** Agents that could take over the schedules of one being shut down. */
  agents: AgentRegistry.Row[];
  pending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (value: string, extra: string) => void;
}) {
  const t = useTranslations("AgentRegistry");
  const [value, setValue] = useState("");
  const [extra, setExtra] = useState("");
  const incomplete = !value.trim() || (change === "handover" && !extra);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!incomplete) onSubmit(value.trim(), extra);
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={t(`titles.${change}`, { name: row.name })}
    >
      <form onSubmit={submit}>
        <Stack gap="sm">
          {change === "owner" || change === "handover" ? (
            <Select
              label={t("newOwner")}
              searchable
              data={people.map((person) => ({
                value: person.id,
                label: person.name,
              }))}
              value={value || null}
              onChange={(next) => setValue(next ?? "")}
              required
            />
          ) : (
            <TextInput
              label={t("reason")}
              value={value}
              onChange={(event) => setValue(event.currentTarget.value)}
              maxLength={500}
              required
              data-autofocus
            />
          )}
          {change === "handover" && (
            <TextInput
              type="date"
              label={t("handOverDate")}
              value={extra}
              onChange={(event) => setExtra(event.currentTarget.value)}
              required
            />
          )}
          {change === "shutdown" && (
            <>
              <Text size="sm" c="dimmed">
                {t("shutdownEffect")}
              </Text>
              <Select
                label={t("successorAgent")}
                clearable
                searchable
                data={agents.map((agent) => ({
                  value: agent.agentID,
                  label: agent.name,
                }))}
                value={extra || null}
                onChange={(next) => setExtra(next ?? "")}
              />
            </>
          )}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending} disabled={incomplete}>
              {t(`changes.${change}`)}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
