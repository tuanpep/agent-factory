"use client";

import {
  Box,
  Button,
  Group,
  NumberInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { Inputs } from "@xone/contracts/inputs";
import { RunInputForm } from "@xone/ui/components/run-input-form";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { inputSchema, type AgentDraft } from "../_lib/agent-form";
import { emptyField, FieldRows } from "./field-rows";

type Patch = (patch: Partial<AgentDraft>) => void;

export function InputSection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents.inputs");
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const fields = Inputs.formFields(inputSchema(draft));

  return (
    <FormSection id="inputs" title={t("title")} description={t("description")}>
      <Stack gap="sm">
        <Group justify="space-between" align="center">
          <Text size="sm" fw={500}>
            {t("fields")}
          </Text>
          <Button
            type="button"
            size="xs"
            leftSection={<IconPlus size={14} aria-hidden />}
            disabled={disabled}
            onClick={() =>
              onChange({ inputFields: [...draft.inputFields, emptyField()] })
            }
          >
            {t("addField")}
          </Button>
        </Group>
        {draft.inputFields.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noFields")}
          </Text>
        ) : (
          <FieldRows
            rows={draft.inputFields}
            onChange={(inputFields) => onChange({ inputFields })}
            issues={issues}
            issuePath="inputFields"
            title={(name) => t("field", { name })}
            removeLabel={(name) => t("removeField", { name })}
            disabled={disabled}
          />
        )}
        {issueAt(issues, "inputFields.duplicate") && (
          <Text size="xs" c="red">
            {issueAt(issues, "inputFields.duplicate")}
          </Text>
        )}
      </Stack>

      <Stack gap="sm">
        <Text size="sm" fw={500}>
          {t("files")}
        </Text>
        <TextInput
          label={t("accept")}
          description={t("acceptHint")}
          value={draft.inputFiles.accept}
          error={issueAt(issues, "inputFiles.accept")}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              inputFiles: {
                ...draft.inputFiles,
                accept: event.currentTarget.value,
              },
            })
          }
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput
            label={t("minFiles")}
            value={draft.inputFiles.min}
            allowDecimal={false}
            min={0}
            disabled={disabled}
            onChange={(value) =>
              onChange({
                inputFiles: { ...draft.inputFiles, min: value },
              })
            }
          />
          <NumberInput
            label={t("maxFiles")}
            value={draft.inputFiles.max}
            allowDecimal={false}
            min={1}
            disabled={disabled}
            onChange={(value) =>
              onChange({
                inputFiles: { ...draft.inputFiles, max: value },
              })
            }
          />
        </SimpleGrid>
        <TextInput
          label={t("filesDescription")}
          value={draft.inputFiles.description}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              inputFiles: {
                ...draft.inputFiles,
                description: event.currentTarget.value,
              },
            })
          }
        />
      </Stack>

      <Stack gap="sm">
        <Text size="sm" fw={500}>
          {t("preview")}
        </Text>
        {fields.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("previewEmpty")}
          </Text>
        ) : (
          <Box
            p="sm"
            style={{ border: "1px solid var(--mantine-color-default-border)" }}
          >
            <RunInputForm
              fields={fields}
              values={preview}
              onChange={setPreview}
              disabled={disabled}
            />
          </Box>
        )}
      </Stack>
    </FormSection>
  );
}
