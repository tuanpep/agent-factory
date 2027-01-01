"use client";

import { Anchor, Button, Group, Select, Stack, Text } from "@mantine/core";
import type { ExternalAgent } from "@xone/contracts/external-agent";
import { PageHeader } from "@xone/ui/components/page-header";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable } from "@/app/_components/data-table";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { ImportModal, RecordModal } from "./inventory-forms";

type Row = {
  id: string;
  name: string;
  /** Undefined for an agent built here. */
  external?: ExternalAgent.Info;
  owner: string;
  purpose: string;
};

async function load() {
  const [external, agents, records, people] = await Promise.all([
    client.externalAgent.list(),
    client.agent.list(),
    client.agent.records(),
    client.agent.recordPeople(),
  ]);
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  const owners = new Map(people.map((person) => [person.id, person.name]));
  const here = records.flatMap((record): Row[] => {
    const name = names.get(record.agentID);
    // Personal agents are their owner's; the company's inventory is the shared ones.
    if (!name || record.scope === "personal") return [];
    return [
      {
        id: record.agentID,
        name,
        owner: owners.get(record.ownerID ?? "") ?? "",
        purpose: record.purpose,
      },
    ];
  });
  const elsewhere = external.map((item) => ({
    id: item.id,
    name: item.name,
    external: item,
    owner: item.owner,
    purpose: item.purpose,
  }));
  return [...here, ...elsewhere].toSorted((a, b) =>
    a.name.localeCompare(b.name),
  );
}

const HERE = "here";

/** The company's agents: those built here next to those an admin recorded as running in other tools. */
export function InventoryPage() {
  const t = useTranslations("Inventory");
  const resource = useResource("inventory", load);
  const [source, setSource] = useState<string | null>(null);
  const [editing, setEditing] = useState<ExternalAgent.Info | "new">();
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<ExternalAgent.Info>();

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

  const tools = [
    ...new Set(
      resource.data.flatMap((row) => (row.external ? [row.external.tool] : [])),
    ),
  ].toSorted();
  const rows = resource.data.filter(
    (row) =>
      source === null ||
      (source === HERE
        ? !row.external
        : row.external?.tool === source.slice(5)),
  );

  return (
    <PageContainer variant="full">
      <Stack gap="md">
        <PageHeader title={t("title")} />
        <Text size="sm">{t("description")}</Text>
        <Group justify="space-between" align="flex-end">
          <Select
            label={t("filter")}
            placeholder={t("all")}
            clearable
            value={source}
            onChange={setSource}
            data={[
              { value: HERE, label: t("here") },
              ...tools.map((tool) => ({ value: `tool:${tool}`, label: tool })),
            ]}
          />
          <Group gap="xs">
            <Button variant="default" onClick={() => setImporting(true)}>
              {t("import.title")}
            </Button>
            <Button onClick={() => setEditing("new")}>{t("add")}</Button>
          </Group>
        </Group>
        <DataTable
          ariaLabel={t("title")}
          rows={rows}
          getRowKey={(row) => row.id}
          minWidth={840}
          empty={<Text c="dimmed">{t("empty")}</Text>}
          columns={[
            {
              key: "name",
              header: t("fields.name"),
              render: (row) =>
                row.external ? (
                  row.external.url ? (
                    <Anchor
                      href={row.external.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {row.name}
                    </Anchor>
                  ) : (
                    row.name
                  )
                ) : (
                  <Anchor component={Link} href={`/agents/${row.id}`}>
                    {row.name}
                  </Anchor>
                ),
            },
            {
              key: "tool",
              header: t("fields.tool"),
              render: (row) => row.external?.tool ?? t("here"),
            },
            {
              key: "owner",
              header: t("fields.owner"),
              render: (row) => row.owner || t("none"),
            },
            {
              key: "purpose",
              header: t("fields.purpose"),
              render: (row) => row.purpose || t("none"),
            },
            {
              key: "status",
              header: t("fields.status"),
              render: (row) =>
                row.external ? t(`status.${row.external.status}`) : null,
            },
            {
              key: "actions",
              header: t("actions"),
              align: "right",
              render: ({ external, name }) =>
                external && (
                  <Group gap="xs" justify="flex-end" wrap="nowrap">
                    <Button
                      size="xs"
                      variant="subtle"
                      aria-label={t("editNamed", { name })}
                      onClick={() => setEditing(external)}
                    >
                      {t("edit")}
                    </Button>
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      aria-label={t("removeNamed", { name })}
                      onClick={() => setRemoving(external)}
                    >
                      {t("remove")}
                    </Button>
                  </Group>
                ),
            },
          ]}
        />
      </Stack>
      {editing && (
        <RecordModal
          current={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => {
            setEditing(undefined);
            resource.reload();
          }}
        />
      )}
      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onImported={resource.reload}
        />
      )}
      {removing && (
        <ConfirmModal
          opened
          onClose={() => setRemoving(undefined)}
          onConfirm={async () => {
            await client.externalAgent.remove(removing.id);
            resource.reload();
          }}
          title={t("removeNamed", { name: removing.name })}
          confirmLabel={t("remove")}
        >
          {t("removeHint")}
        </ConfirmModal>
      )}
    </PageContainer>
  );
}
