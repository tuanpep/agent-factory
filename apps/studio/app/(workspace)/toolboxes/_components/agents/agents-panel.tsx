"use client";

import { Anchor, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";

/** Agents that reference this toolbox, with the published version each one resolves to. */
export function ToolboxAgentsPanel({
  detail,
  onNavigate,
}: {
  detail: Toolbox.Detail;
  onNavigate?: React.ComponentProps<typeof Link>["onNavigate"];
}) {
  const t = useTranslations("Toolboxes.agents");
  const id = detail.id;
  const published = detail.publishedVersion;
  const load = useCallback(async () => {
    if (published === null) return [];
    const [version, versions] = await Promise.all([
      client.toolbox.version(id, published),
      client.toolbox.versions(id),
    ]);
    return version.references.map((reference) => ({
      ...reference,
      semver: versions.find((entry) => entry.version === reference.version)
        ?.semver,
    }));
  }, [id, published]);
  const agents = useResource(
    `toolbox:${id}:agents:${published ?? "none"}`,
    load,
  );
  const columns: DataTableColumn<NonNullable<typeof agents.data>[number]>[] = [
    {
      key: "agent",
      header: t("columns.agent"),
      render: (row) => (
        <Anchor
          component={Link}
          href={`/agents/${row.agentID}`}
          size="sm"
          fw={500}
          onNavigate={onNavigate}
        >
          {row.agentName}
        </Anchor>
      ),
    },
    {
      key: "version",
      header: t("columns.version"),
      render: (row) => (
        <Text size="sm" ff="monospace">
          {row.semver ?? `v${row.version}`}
        </Text>
      ),
    },
    {
      key: "tools",
      header: t("columns.tools"),
      render: (row) => (
        <Text size="sm" ff="monospace">
          {row.tools.length > 0 ? row.tools.join(", ") : t("allTools")}
        </Text>
      ),
    },
  ];

  return (
    <FormSection id="agents" title={t("title")} description={t("description")}>
      <DataTable
        ariaLabel={t("title")}
        columns={columns}
        rows={agents.data ?? []}
        getRowKey={(row) => `${row.agentID}:${row.version}`}
        loading={agents.data === undefined && agents.error === undefined}
        error={
          agents.error === undefined ? undefined : errorMessage(agents.error)
        }
        onRetry={agents.reload}
        minWidth={420}
        empty={
          <Text size="sm" c="dimmed">
            {t(published === null ? "unpublished" : "empty")}
          </Text>
        }
      />
    </FormSection>
  );
}
