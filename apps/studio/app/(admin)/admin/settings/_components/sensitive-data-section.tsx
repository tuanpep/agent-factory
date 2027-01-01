"use client";

import { Checkbox, Group, Select, Text } from "@mantine/core";
import { Guardrail } from "@xone/contracts/guardrail";
import type { Settings } from "@xone/contracts/settings";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";

type SensitiveData = Settings.Info["sensitiveData"];

export function SensitiveDataSection({
  value,
  issues,
  disabled,
  onChange,
}: {
  value: SensitiveData;
  issues: Issues;
  disabled: boolean;
  onChange: (value: SensitiveData) => void;
}) {
  const t = useTranslations("Settings.sensitiveData");

  return (
    <FormSection id="sensitive-data-settings" title={t("title")}>
      <Text size="sm" c="dimmed">
        {t("hint")}
      </Text>
      <Select
        label={t("mode")}
        description={t("modeHint")}
        data={[
          { value: "observe", label: t("observe") },
          { value: "enforce", label: t("enforce") },
        ]}
        value={value.mode}
        onChange={(mode) =>
          onChange({
            ...value,
            mode: mode === "enforce" ? "enforce" : "observe",
          })
        }
        allowDeselect={false}
        disabled={disabled}
      />
      <Select
        label={t("action")}
        data={[
          { value: "redact", label: t("redact") },
          { value: "block", label: t("block") },
        ]}
        value={value.action}
        onChange={(action) =>
          onChange({
            ...value,
            action: action === "block" ? "block" : "redact",
          })
        }
        allowDeselect={false}
        disabled={disabled}
      />
      <Checkbox.Group
        id={fieldAnchorId("sensitiveData.types")}
        label={t("types")}
        value={value.types}
        onChange={(next) =>
          onChange({
            ...value,
            types: Guardrail.PiiType.options.filter((type) =>
              next.includes(type),
            ),
          })
        }
        error={issueAt(issues, "sensitiveData.types")}
      >
        <Group gap="md" mt="xs">
          {Guardrail.PiiType.options.map((type) => (
            <Checkbox
              key={type}
              value={type}
              label={t(`type.${type}`)}
              disabled={disabled}
            />
          ))}
        </Group>
      </Checkbox.Group>
    </FormSection>
  );
}
