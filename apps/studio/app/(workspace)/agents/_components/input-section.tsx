"use client";

import {
  ActionIcon,
  Box,
  Button,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { Inputs } from "@xone/contracts/inputs";
import { RunInputForm } from "@xone/ui/components/run-input-form";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { issueAt, type Issues } from "@/app/_lib/issues";
import {
  inputSchema,
  type AgentDraft,
  type InputFieldDraft,
} from "../_lib/agent-form";

type Patch = (patch: Partial<AgentDraft>) => void;

const FIELD_TYPES: InputFieldDraft["type"][] = [
  "string",
  "date",
  "number",
  "integer",
  "boolean",
  "enum",
];

const emptyField = (): InputFieldDraft => ({
  name: "",
  type: "string",
  required: false,
  description: "",
  enumValues: "",
});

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
  const tFields = useTranslations("Agents.inputs.types");
  const [preview, setPreview] = useState<Record<string, unknown>>({});
  const fields = Inputs.formFields(inputSchema(draft));

  const updateField = (index: number, patch: Partial<InputFieldDraft>) =>
    onChange({
      inputFields: draft.inputFields.map((field, at) =>
        at === index ? { ...field, ...patch } : field,
      ),
    });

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
          <Stack gap="sm">
            {draft.inputFields.map((field, index) => (
              <Box
                key={index}
                p="sm"
                style={{
                  border: "1px solid var(--mantine-color-default-border)",
                }}
              >
                <Stack gap="xs">
                  <Group justify="space-between" align="flex-start">
                    <Text size="sm" fw={500}>
                      {t("field", { name: String(index + 1) })}
                    </Text>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      size="lg"
                      aria-label={t("removeField", { name: String(index + 1) })}
                      disabled={disabled}
                      onClick={() =>
                        onChange({
                          inputFields: draft.inputFields.filter(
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
                      label={t("name")}
                      value={field.name}
                      error={issueAt(issues, `inputFields.${index}.name`)}
                      disabled={disabled}
                      onChange={(event) =>
                        updateField(index, {
                          name: event.currentTarget.value,
                        })
                      }
                    />
                    <Select
                      label={t("type")}
                      data={FIELD_TYPES.map((value) => ({
                        value,
                        label: tFields(value),
                      }))}
                      value={field.type}
                      allowDeselect={false}
                      disabled={disabled}
                      onChange={(value) => {
                        if (
                          value &&
                          FIELD_TYPES.includes(value as InputFieldDraft["type"])
                        )
                          updateField(index, {
                            type: value as InputFieldDraft["type"],
                          });
                      }}
                    />
                  </SimpleGrid>
                  <TextInput
                    label={t("fieldDescription")}
                    value={field.description}
                    disabled={disabled}
                    onChange={(event) =>
                      updateField(index, {
                        description: event.currentTarget.value,
                      })
                    }
                  />
                  {field.type === "enum" && (
                    <TextInput
                      label={t("enumValues")}
                      description={t("enumValuesHint")}
                      value={field.enumValues}
                      error={issueAt(issues, `inputFields.${index}.enumValues`)}
                      disabled={disabled}
                      onChange={(event) =>
                        updateField(index, {
                          enumValues: event.currentTarget.value,
                        })
                      }
                    />
                  )}
                  <Switch
                    label={t("required")}
                    checked={field.required}
                    disabled={disabled}
                    onChange={(event) =>
                      updateField(index, {
                        required: event.currentTarget.checked,
                      })
                    }
                  />
                </Stack>
              </Box>
            ))}
          </Stack>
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
