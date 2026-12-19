"use client";

import {
  Alert,
  Checkbox,
  List,
  NumberInput,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { JsonField } from "@/app/_components/json-field";
import type { Issues } from "@/app/_lib/issues";
import type { ParameterRow } from "../../_lib/toolbox-form";

export function TestArguments({
  structured,
  params,
  inputs,
  argIssues,
  argumentError,
  argumentsText,
  controlsDisabled,
  pending,
  onInput,
  onArgumentsChange,
}: {
  structured: boolean;
  params?: ParameterRow[];
  inputs: Record<string, string>;
  argIssues: Issues;
  argumentError?: string;
  argumentsText: string;
  controlsDisabled: boolean;
  pending: boolean;
  onInput: (name: string, value: string) => void;
  onArgumentsChange: (value: string) => void;
}) {
  const t = useTranslations("Toolboxes");

  return (
    <>
      {structured ? (
        <Stack gap="sm">
          <Stack gap={2}>
            <Text fw={600} size="sm">
              {t("test.arguments")}
            </Text>
            <Text size="sm" c="dimmed">
              {t("test.argumentsHint")}
            </Text>
          </Stack>
          {(params ?? []).length === 0 && (
            <Text size="sm" c="dimmed">
              {t("test.noParameters")}
            </Text>
          )}
          {(params ?? []).map((param) => {
            const id = fieldAnchorId(`test.arguments.${param.name}`);
            const error = argIssues[param.name]
              ? t(`test.argumentErrors.${argIssues[param.name]}`)
              : undefined;
            if (param.type === "boolean") {
              return (
                <Checkbox
                  key={param.name}
                  id={id}
                  label={param.name}
                  description={param.description || undefined}
                  checked={(inputs[param.name] ?? "false") === "true"}
                  onChange={(event) =>
                    onInput(
                      param.name,
                      event.currentTarget.checked ? "true" : "false",
                    )
                  }
                  error={error}
                  disabled={controlsDisabled || pending}
                />
              );
            }
            if (param.type === "number" || param.type === "integer") {
              return (
                <NumberInput
                  key={param.name}
                  id={id}
                  label={param.name}
                  description={param.description || undefined}
                  required={param.required}
                  value={inputs[param.name] ?? ""}
                  onChange={(value) =>
                    onInput(
                      param.name,
                      typeof value === "number" || typeof value === "bigint"
                        ? String(value)
                        : value,
                    )
                  }
                  allowDecimal={param.type === "number"}
                  allowNegative
                  error={error}
                  disabled={controlsDisabled || pending}
                />
              );
            }
            return (
              <TextInput
                key={param.name}
                id={id}
                label={param.name}
                description={param.description || undefined}
                required={param.required}
                value={inputs[param.name] ?? ""}
                onChange={(event) =>
                  onInput(param.name, event.currentTarget.value)
                }
                error={error}
                disabled={controlsDisabled || pending}
              />
            );
          })}
        </Stack>
      ) : (
        <JsonField
          id={fieldAnchorId("test.arguments")}
          label={t("test.argumentsJson")}
          description={t("test.argumentsJsonHint")}
          value={argumentsText}
          onChange={onArgumentsChange}
          error={argumentError}
          disabled={controlsDisabled || pending}
        />
      )}

      {Object.keys(argIssues).length > 0 && (
        <Alert color="red" title={t("test.argumentIssuesTitle")} role="alert">
          <List size="sm">
            {Object.entries(argIssues).map(([name, code]) => (
              <List.Item key={name}>
                {name}: {t(`test.argumentErrors.${code}`)}
              </List.Item>
            ))}
          </List>
        </Alert>
      )}
    </>
  );
}
