"use client";

import { Alert, Badge, Card, Group, Select, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { StatusBadge } from "@/app/_components/status-badge";
import { formatDateTimeValue } from "@/app/_lib/format";
import {
  apiOperationEntries,
  testDisabledReasonKey,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";
import { TestOperationBody } from "./test-operation-body";

export function TestPanel({
  toolboxID,
  draft,
  lastTest,
  canManage,
  dirty,
}: {
  toolboxID?: string;
  draft: ToolboxDraft;
  lastTest: Toolbox.TestRecord | null;
  canManage: boolean;
  dirty: boolean;
}) {
  const t = useTranslations("Toolboxes");
  const format = useFormatter();
  const [selectedName, setSelectedName] = useState<string>();

  const entries = useMemo(
    () => apiOperationEntries(draft.sources),
    [draft.sources],
  );
  const selectedEntry =
    entries.find((entry) => entry.operation.name === selectedName) ??
    entries[0];
  const multipleSources = new Set(entries.map((entry) => entry.index)).size > 1;
  const sourceLabel = (index: number, name: string) =>
    name.trim() || t("sources.untitled", { count: index + 1 });
  const disabledKey = testDisabledReasonKey({
    toolboxID,
    canManage,
    dirty,
    hasOperations: selectedEntry !== undefined,
  });
  const disabledReason = disabledKey ? t(disabledKey) : undefined;

  return (
    <FormSection
      id="test"
      title={t("test.title")}
      description={t("test.description")}
    >
      {!selectedEntry ? (
        <Text size="sm" c="dimmed">
          {t("test.noOperations")}
        </Text>
      ) : (
        <Stack gap="md">
          {disabledReason && (
            <Alert color="yellow" role="status">
              <Text size="sm">{disabledReason}</Text>
            </Alert>
          )}
          <Group align="flex-end" gap="sm" wrap="wrap">
            <Select
              label={t("test.operation")}
              data={entries.map((entry) => ({
                value: entry.operation.name,
                label: multipleSources
                  ? `${sourceLabel(entry.index, entry.source.name)} / ${
                      entry.operation.name ||
                      t("operations.untitled", {
                        count: entry.operationIndex + 1,
                      })
                    }`
                  : entry.operation.name ||
                    t("operations.untitled", {
                      count: entry.operationIndex + 1,
                    }),
              }))}
              value={selectedEntry.operation.name || null}
              onChange={(value) => {
                if (value !== null) setSelectedName(value);
              }}
              allowDeselect={false}
              maw={420}
              comboboxProps={{ withinPortal: true }}
            />
            <Group gap="xs" pb={6} wrap="wrap">
              <StatusBadge kind="risk" value={selectedEntry.operation.risk} />
              {multipleSources && (
                <Text size="sm" c="dimmed">
                  {sourceLabel(selectedEntry.index, selectedEntry.source.name)}
                </Text>
              )}
            </Group>
          </Group>

          <TestOperationBody
            key={`${selectedEntry.index}:${selectedEntry.operationIndex}:${selectedEntry.operation.name}:${selectedEntry.operation.parameters}`}
            toolboxID={toolboxID}
            draft={draft}
            selectedEntry={selectedEntry}
            disabledReason={disabledReason}
          />
        </Stack>
      )}

      <Stack gap="sm">
        <Text fw={600} size="sm">
          {t("test.lastTest.title")}
        </Text>
        {lastTest ? (
          <Card withBorder padding="sm" radius="sm">
            <Stack gap={4}>
              <Group justify="space-between" align="center" wrap="wrap">
                <Badge
                  variant="light"
                  color={lastTest.passed ? "green" : "red"}
                >
                  {lastTest.passed
                    ? t("test.result.passed")
                    : t("test.result.failed")}
                </Badge>
                <Text
                  size="xs"
                  c="dimmed"
                  component="time"
                  dateTime={lastTest.createdAt}
                >
                  {formatDateTimeValue(lastTest.createdAt, format.dateTime)}
                </Text>
              </Group>
              <Text size="sm" fw={500}>
                {lastTest.operation} ·{" "}
                {t("test.lastTest.version", { version: lastTest.version })}
              </Text>
              <Text size="sm" ff="monospace">
                {lastTest.result.request.method} {lastTest.result.request.url}
              </Text>
              {lastTest.result.error && (
                <Text size="sm" c="red">
                  {lastTest.result.error}
                </Text>
              )}
            </Stack>
          </Card>
        ) : (
          <Text size="sm" c="dimmed">
            {t("test.lastTest.none")}
          </Text>
        )}
      </Stack>
    </FormSection>
  );
}
