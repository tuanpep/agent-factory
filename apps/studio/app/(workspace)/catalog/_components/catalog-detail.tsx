"use client";

import {
  Anchor,
  Box,
  Drawer,
  Paper,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core";
import type { Catalog } from "@xone/contracts/catalog";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { FormSection } from "@/app/_components/form-section";
import { StatusBadge } from "@/app/_components/status-badge";
import { formatDateTimeValue } from "@/app/_lib/format";
import {
  formatHash,
  formatParameters,
  formatVersion,
  patternRowKey,
  sourceHref,
  sourceName,
  type CatalogPattern,
} from "../_lib/catalog-search";

function Mono({ children }: { children: ReactNode }) {
  return (
    <Text
      size="sm"
      ff="monospace"
      style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
    >
      {children}
    </Text>
  );
}

function DetailField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed" fw={500}>
        {label}
      </Text>
      <Box>{children}</Box>
    </Stack>
  );
}

function ToolDetail({ tool }: { tool: Catalog.Tool }) {
  const format = useFormatter();
  const t = useTranslations("Catalog");
  const source = tool.source;
  const patterns = tool.permission.patterns;
  const patternColumns: DataTableColumn<CatalogPattern>[] = [
    {
      key: "tool",
      header: t("detail.patterns.tool"),
      render: (pattern) => (
        <Text size="sm" ff="monospace">
          {pattern.tool}
        </Text>
      ),
    },
    {
      key: "pattern",
      header: t("detail.patterns.pattern"),
      render: (pattern) => (
        <Text size="sm" ff="monospace">
          {pattern.pattern}
        </Text>
      ),
    },
    {
      key: "action",
      header: t("detail.patterns.action"),
      render: (pattern) => (
        <StatusBadge kind="permission" value={pattern.action} />
      ),
    },
  ];

  return (
    <Stack gap="lg">
      <FormSection title={t("detail.sections.overview")}>
        <Stack gap={4}>
          <Text size="xs" c="dimmed" fw={500}>
            {t("detail.description")}
          </Text>
          <Text
            size="sm"
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {tool.description || t("detail.noDescription")}
          </Text>
        </Stack>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <DetailField label={t("detail.category")}>
            <Text size="sm">{tool.category}</Text>
          </DetailField>
          <DetailField label={t("detail.risk")}>
            <StatusBadge kind="risk" value={tool.risk} />
          </DetailField>
          <DetailField label={t("detail.strict")}>
            <Text size="sm">
              {tool.strict ? t("detail.yes") : t("detail.no")}
            </Text>
          </DetailField>
        </SimpleGrid>
      </FormSection>

      <FormSection title={t("detail.sections.source")}>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <DetailField label={t("detail.sourceType")}>
            <Text size="sm">
              {t(
                source.type === "toolbox"
                  ? "detail.sourceTypes.toolbox"
                  : "detail.sourceTypes.mcp",
              )}
            </Text>
          </DetailField>
          <DetailField
            label={t(
              source.type === "toolbox"
                ? "detail.toolboxName"
                : "detail.mcpServer",
            )}
          >
            <Anchor
              component={Link}
              href={sourceHref(source)}
              size="sm"
              fw={500}
              style={{ overflowWrap: "anywhere" }}
            >
              {sourceName(source)}
            </Anchor>
          </DetailField>
          <DetailField label={t("detail.version")}>
            <Text size="sm" ff="monospace">
              {formatVersion(tool.version)}
            </Text>
          </DetailField>
          {source.type === "toolbox" && (
            <DetailField label={t("detail.sourceID")}>
              <Mono>{source.sourceID}</Mono>
            </DetailField>
          )}
          {source.type === "toolbox" && (
            <DetailField label={t("detail.toolboxID")}>
              <Mono>{source.toolboxID}</Mono>
            </DetailField>
          )}
          {source.type === "mcp" && (
            <DetailField label={t("detail.prefix")}>
              <Mono>{source.prefix}</Mono>
            </DetailField>
          )}
          {source.type === "mcp" && (
            <DetailField label={t("detail.remoteName")}>
              <Mono>{source.remoteName}</Mono>
            </DetailField>
          )}
          {source.type === "mcp" && (
            <DetailField label={t("detail.mcpID")}>
              <Mono>{source.mcpID}</Mono>
            </DetailField>
          )}
        </SimpleGrid>
      </FormSection>

      <FormSection title={t("detail.sections.pin")}>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <DetailField label={t("detail.pinSourceID")}>
            <Mono>{tool.pin.sourceID}</Mono>
          </DetailField>
          <DetailField label={t("detail.pinToolName")}>
            <Mono>{tool.pin.toolName}</Mono>
          </DetailField>
          {tool.pin.toolboxID !== undefined && (
            <DetailField label={t("detail.pinToolboxID")}>
              <Mono>{tool.pin.toolboxID}</Mono>
            </DetailField>
          )}
          {tool.pin.toolboxVersion !== undefined && (
            <DetailField label={t("detail.pinToolboxVersion")}>
              <Text size="sm" ff="monospace">
                {formatVersion(tool.pin.toolboxVersion)}
              </Text>
            </DetailField>
          )}
        </SimpleGrid>
        <DetailField label={t("detail.definitionHash")}>
          <Mono>{tool.pin.definitionHash}</Mono>
        </DetailField>
      </FormSection>

      <FormSection title={t("detail.sections.review")}>
        <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm">
          <DetailField label={t("detail.reviewState")}>
            <StatusBadge kind="mcpReview" value={tool.review.state} />
          </DetailField>
          <DetailField label={t("detail.reviewedAt")}>
            <Text size="sm">
              {formatDateTimeValue(tool.review.reviewedAt, format.dateTime)}
            </Text>
          </DetailField>
        </SimpleGrid>
        <DetailField label={t("detail.baselineHash")}>
          <Mono>{formatHash(tool.review.baselineHash)}</Mono>
        </DetailField>
        <DetailField label={t("detail.currentHash")}>
          <Mono>{formatHash(tool.review.currentHash)}</Mono>
        </DetailField>
      </FormSection>

      <FormSection title={t("detail.sections.permissions")}>
        <DetailField label={t("detail.permissionDefault")}>
          <StatusBadge kind="permission" value={tool.permission.default} />
        </DetailField>
        <DataTable
          ariaLabel={t("detail.patterns.caption")}
          columns={patternColumns}
          rows={patterns}
          getRowKey={patternRowKey}
          minWidth={320}
          empty={
            <Text size="sm" c="dimmed">
              {t("detail.patterns.empty")}
            </Text>
          }
        />
      </FormSection>

      <Stack gap={4}>
        <Text size="xs" c="dimmed" fw={500}>
          {t("detail.parameters")}
        </Text>
        <Paper withBorder p="sm" radius="sm">
          <Box
            component="pre"
            role="region"
            aria-label={t("detail.parameters")}
            tabIndex={0}
            style={{
              margin: 0,
              overflowX: "auto",
              fontFamily: "var(--mantine-font-family-monospace)",
              fontSize: "var(--mantine-font-size-xs)",
              lineHeight: 1.5,
            }}
          >
            {formatParameters(tool.parameters)}
          </Box>
        </Paper>
      </Stack>
    </Stack>
  );
}

/** Read-only tool detail panel backed by the URL `tool` selection. */
export function CatalogDetailDrawer({
  tool,
  requestedName,
  opened,
  onClose,
}: {
  tool: Catalog.Tool | undefined;
  requestedName: string | undefined;
  opened: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Catalog");
  const tComponents = useTranslations("Components");
  const title = tool ? (
    <Text
      component="span"
      ff="monospace"
      fw={600}
      style={{ overflowWrap: "anywhere" }}
    >
      {tool.name}
    </Text>
  ) : (
    t("detail.notFoundTitle")
  );

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="lg"
      title={title}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      {tool ? (
        <ToolDetail tool={tool} />
      ) : (
        <Text size="sm">
          {t("detail.notFoundDescription", { name: requestedName ?? "" })}
        </Text>
      )}
    </Drawer>
  );
}
