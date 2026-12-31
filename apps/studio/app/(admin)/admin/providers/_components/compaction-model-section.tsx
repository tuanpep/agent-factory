"use client";

import { Autocomplete, Select, SimpleGrid, Switch } from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import type { Settings } from "@xone/contracts/settings";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";

type Choice = NonNullable<Settings.Info["compaction"]["model"]>;

/** The admin-chosen model that writes conversation summaries. Off: the agent's own model, at the trigger. */
export function CompactionModelSection({
  model,
  providers,
  issues,
  disabled,
  onChange,
}: {
  model: Choice | undefined;
  providers: readonly Provider.Info[];
  issues: Issues;
  disabled?: boolean;
  onChange: (next: Choice | undefined) => void;
}) {
  const t = useTranslations("Settings.compactionModel");
  const enabled = model !== undefined;
  const provider = providers.find((entry) => entry.id === model?.provider);

  return (
    <FormSection
      id="compaction-model"
      title={t("title")}
      description={t("description")}
    >
      <Switch
        id={fieldAnchorId("compaction.model")}
        label={t("enable")}
        checked={enabled}
        disabled={disabled || providers.length === 0}
        onChange={(event) => {
          if (!event.currentTarget.checked) {
            onChange(undefined);
            return;
          }
          const first = providers[0];
          if (!first) return;
          onChange({
            provider: first.id,
            model: first.models[0] ?? "",
          });
        }}
      />
      {model && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            id={fieldAnchorId("compaction.model.provider")}
            label={t("provider")}
            data={providers.map((entry) => ({
              value: entry.id,
              label: entry.name,
            }))}
            value={model.provider}
            onChange={(value) => {
              const next = providers.find((entry) => entry.id === value);
              if (next)
                onChange({
                  provider: next.id,
                  model: next.models[0] ?? "",
                });
            }}
            allowDeselect={false}
            error={issueAt(issues, "compaction.model.provider")}
            disabled={disabled}
          />
          <Autocomplete
            id={fieldAnchorId("compaction.model.model")}
            label={t("model")}
            data={provider?.models ?? []}
            value={model.model}
            onChange={(next) => onChange({ ...model, model: next })}
            error={issueAt(issues, "compaction.model.model")}
            disabled={disabled}
            required
          />
        </SimpleGrid>
      )}
    </FormSection>
  );
}
