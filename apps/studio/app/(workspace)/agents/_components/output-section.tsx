"use client";

import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Group,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";
import {
  preservedInputProperties,
  resultSchemaEditable,
  type AgentDraft,
  type OutputFileDraft,
} from "../_lib/agent-form";
import { emptyField, FieldRows } from "./field-rows";

const SCHEMA_PATH = "io.output.schema";
const TEMPLATE_PATH = "io.output.filenameTemplate";
const TEMPLATE_EXAMPLE = "report-{runId}-{index}";

const emptyFile = (): OutputFileDraft => ({
  name: "",
  mediaType: "",
  required: false,
});

/** The run's declared result, expected files and generated filename rule. */
export function OutputSection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: AgentDraft;
  onChange: (patch: Partial<AgentDraft>) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents.outputs");
  const editable = resultSchemaEditable(draft.resultSchemaBase);
  const preserved = preservedInputProperties(draft.resultSchemaBase).map(
    ([name]) => name,
  );
  const schemaIssue = issues[SCHEMA_PATH];

  const updateFile = (index: number, patch: Partial<OutputFileDraft>) =>
    onChange({
      outputFiles: draft.outputFiles.map((file, at) =>
        at === index ? { ...file, ...patch } : file,
      ),
    });

  return (
    <FormSection id="outputs" title={t("title")} description={t("description")}>
      <Stack gap="sm" id={fieldAnchorId(SCHEMA_PATH)}>
        <Group justify="space-between" align="center">
          <Text size="sm" fw={500}>
            {t("resultSchema")}
          </Text>
          <Button
            type="button"
            size="xs"
            leftSection={<IconPlus size={14} aria-hidden />}
            disabled={disabled || !editable}
            onClick={() =>
              onChange({ resultFields: [...draft.resultFields, emptyField()] })
            }
          >
            {t("addResultField")}
          </Button>
        </Group>
        {draft.resultFields.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t(draft.resultSchemaBase ? "noEditableFields" : "noResultFields")}
          </Text>
        ) : (
          <FieldRows
            rows={draft.resultFields}
            onChange={(resultFields) => onChange({ resultFields })}
            issues={issues}
            issuePath={SCHEMA_PATH}
            title={(name) => t("resultField", { name })}
            removeLabel={(name) => t("removeResultField", { name })}
            disabled={disabled}
          />
        )}
        {preserved.length > 0 && (
          <Text size="sm" c="dimmed">
            {t("preservedFields", { names: preserved.join(", ") })}
          </Text>
        )}
        {(schemaIssue || !editable) && (
          <Alert color={schemaIssue ? "red" : "yellow"}>
            <Stack gap="xs">
              <Text size="sm">{schemaIssue ?? t("unsupportedSchema")}</Text>
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    resultSchemaBase: undefined,
                    resultFields: [],
                  })
                }
              >
                {t("removeSchema")}
              </Button>
            </Stack>
          </Alert>
        )}
      </Stack>

      <Stack gap="sm" id={fieldAnchorId("io.output.files")}>
        <Group justify="space-between" align="center">
          <Text size="sm" fw={500}>
            {t("files")}
          </Text>
          <Button
            type="button"
            size="xs"
            leftSection={<IconPlus size={14} aria-hidden />}
            disabled={disabled}
            onClick={() =>
              onChange({ outputFiles: [...draft.outputFiles, emptyFile()] })
            }
          >
            {t("addFile")}
          </Button>
        </Group>
        <Text size="sm" c="dimmed">
          {t("filesHelp")}
        </Text>
        {draft.outputFiles.length === 0 && (
          <Text size="sm" c="dimmed">
            {t("noFiles")}
          </Text>
        )}
        {draft.outputFiles.map((file, index) => (
          <Box
            key={index}
            p="sm"
            style={{ border: "1px solid var(--mantine-color-default-border)" }}
          >
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start">
                <Text size="sm" fw={500}>
                  {t("file", { name: String(index + 1) })}
                </Text>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  size="lg"
                  aria-label={t("removeFile", { name: String(index + 1) })}
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      outputFiles: draft.outputFiles.filter(
                        (_, at) => at !== index,
                      ),
                    })
                  }
                >
                  <IconTrash size={16} aria-hidden />
                </ActionIcon>
              </Group>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput
                  id={fieldAnchorId(`io.output.files.${index}.name`)}
                  label={t("fileName")}
                  value={file.name}
                  error={issueAt(issues, `io.output.files.${index}.name`)}
                  disabled={disabled}
                  onChange={(event) =>
                    updateFile(index, { name: event.currentTarget.value })
                  }
                />
                <TextInput
                  id={fieldAnchorId(`io.output.files.${index}.mediaType`)}
                  label={t("mediaType")}
                  placeholder="text/markdown"
                  value={file.mediaType}
                  error={issueAt(issues, `io.output.files.${index}.mediaType`)}
                  disabled={disabled}
                  onChange={(event) =>
                    updateFile(index, { mediaType: event.currentTarget.value })
                  }
                />
              </SimpleGrid>
              <Switch
                label={t("fileRequired")}
                checked={file.required}
                disabled={disabled}
                onChange={(event) =>
                  updateFile(index, { required: event.currentTarget.checked })
                }
              />
            </Stack>
          </Box>
        ))}
      </Stack>

      <TextInput
        id={fieldAnchorId(TEMPLATE_PATH)}
        label={t("filenameTemplate")}
        description={t("filenameTemplateHelp", {
          nameToken: "{name}",
          runToken: "{runId}",
          indexToken: "{index}",
          example: TEMPLATE_EXAMPLE,
        })}
        placeholder={TEMPLATE_EXAMPLE}
        value={draft.filenameTemplate}
        onChange={(event) =>
          onChange({ filenameTemplate: event.currentTarget.value })
        }
        error={issueAt(issues, TEMPLATE_PATH)}
        disabled={disabled}
      />
    </FormSection>
  );
}
