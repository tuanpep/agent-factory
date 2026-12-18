"use client";

import { SimpleGrid, Switch, Textarea, TextInput } from "@mantine/core";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import type { Issues } from "@/app/_lib/issues";
import type { ToolboxDraft } from "../../_lib/toolbox-form";

export function GeneralPanel({
  draft,
  issues,
  readOnly,
  prefixEditable,
  onChange,
}: {
  draft: ToolboxDraft;
  issues: Issues;
  readOnly: boolean;
  prefixEditable: boolean;
  onChange: (
    patch: Partial<
      Pick<
        ToolboxDraft,
        "name" | "description" | "category" | "prefix" | "enabled"
      >
    >,
  ) => void;
}) {
  const t = useTranslations("Toolboxes");
  const tEditor = useTranslations("Toolboxes.editor");

  return (
    <FormSection
      id="general"
      title={t("general.title")}
      description={t("general.description")}
    >
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput
          id={fieldAnchorId("name")}
          label={t("general.name")}
          placeholder={t("general.namePlaceholder")}
          value={draft.name}
          onChange={(event) => onChange({ name: event.currentTarget.value })}
          error={issues.name}
          required
          readOnly={readOnly}
          autoComplete="off"
        />
        <TextInput
          id={fieldAnchorId("prefix")}
          label={t("general.prefix")}
          placeholder={t("general.prefixPlaceholder")}
          value={draft.prefix}
          onChange={(event) => onChange({ prefix: event.currentTarget.value })}
          error={issues.prefix}
          description={
            prefixEditable ? tEditor("prefixHint") : tEditor("prefixImmutable")
          }
          required
          readOnly={readOnly || !prefixEditable}
          autoComplete="off"
        />
      </SimpleGrid>
      <Textarea
        id={fieldAnchorId("description")}
        label={t("general.description")}
        value={draft.description}
        onChange={(event) =>
          onChange({ description: event.currentTarget.value })
        }
        error={issues.description}
        minRows={3}
        readOnly={readOnly}
      />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput
          id={fieldAnchorId("category")}
          label={t("general.category")}
          placeholder={t("general.categoryPlaceholder")}
          value={draft.category}
          onChange={(event) =>
            onChange({ category: event.currentTarget.value })
          }
          error={issues.category}
          readOnly={readOnly}
          autoComplete="off"
        />
        <Switch
          id={fieldAnchorId("enabled")}
          label={t("general.enabled")}
          description={t("general.enabledDescription")}
          checked={draft.enabled}
          onChange={(event) =>
            onChange({ enabled: event.currentTarget.checked })
          }
          error={issues.enabled}
          disabled={readOnly}
        />
      </SimpleGrid>
    </FormSection>
  );
}
