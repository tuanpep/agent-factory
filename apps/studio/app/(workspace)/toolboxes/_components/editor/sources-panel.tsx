"use client";

import { Button, Group, Stack, Text } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { FormSection } from "@/app/_components/form-section";
import type { Issues } from "@/app/_lib/issues";
import {
  newApiSource,
  newNativeSource,
  removeSource,
  updateApiSource,
  updateNativeSource,
  type ApiSourceDraft,
  type NativeSourceDraft,
  type SourceDraft,
} from "../../_lib/toolbox-form";
import { SourceCard } from "./source-card";

export function SourcesPanel({
  sources,
  issues,
  readOnly,
  secretNames,
  onChange,
}: {
  sources: SourceDraft[];
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  onChange: (sources: SourceDraft[]) => void;
}) {
  const t = useTranslations("Toolboxes");

  function updateApi(index: number, patch: Partial<ApiSourceDraft>) {
    onChange(updateApiSource(sources, index, patch));
  }

  function updateNative(index: number, patch: Partial<NativeSourceDraft>) {
    onChange(updateNativeSource(sources, index, patch));
  }

  return (
    <FormSection
      id="sources"
      title={t("sources.title")}
      description={t("sources.description")}
      actions={
        <Group gap="xs">
          <Button
            type="button"
            variant="default"
            size="sm"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([
                ...sources,
                newApiSource(sources.map((source) => source.id)),
              ])
            }
            disabled={readOnly}
          >
            {t("sources.addApi")}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([
                ...sources,
                newNativeSource(sources.map((source) => source.id)),
              ])
            }
            disabled={readOnly}
          >
            {t("sources.addNative")}
          </Button>
        </Group>
      }
    >
      {sources.length === 0 ? (
        <Stack gap={4} py="md">
          <Text fw={600}>{t("sources.emptyTitle")}</Text>
          <Text size="sm" c="dimmed">
            {t("sources.emptyDescription")}
          </Text>
        </Stack>
      ) : (
        <Stack gap="sm">
          {sources.map((source, index) => (
            <SourceCard
              key={index}
              source={source}
              index={index}
              issues={issues}
              readOnly={readOnly}
              secretNames={secretNames}
              onUpdateApi={(patch) => updateApi(index, patch)}
              onUpdateNative={(patch) => updateNative(index, patch)}
              onRemove={() => onChange(removeSource(sources, index))}
            />
          ))}
        </Stack>
      )}
    </FormSection>
  );
}
