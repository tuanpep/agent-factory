"use client";

import {
  Button,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { JsonField } from "@/app/_components/json-field";
import { PairsEditor, type PairRow } from "@/app/_components/pairs-editor";
import { SchemaParamsEditor } from "@/app/_components/schema-params-editor";
import { StatusBadge } from "@/app/_components/status-badge";
import type { Issues } from "@/app/_lib/issues";
import {
  fixedQueryPairs,
  fixedQueryText,
  flatParameters,
  parseJsonText,
  permissionDefault,
  splitList,
  type OperationDraft,
} from "../../_lib/toolbox-form";

const METHODS: Toolbox.HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const RISKS: Toolbox.Risk[] = ["read", "write", "destructive"];

function OperationSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap="xs" component="section">
      <Title order={3} size="h5">
        {title}
      </Title>
      {children}
    </Stack>
  );
}

export function OperationEditor({
  operation,
  prefix,
  issues,
  readOnly,
  fallbackName,
  onChange,
  onRemove,
}: {
  operation: OperationDraft;
  /** Source/operation path prefix, e.g. `sources.0.operations.1`, for error anchors. */
  prefix: string;
  issues: Issues;
  readOnly: boolean;
  fallbackName: string;
  onChange: (patch: Partial<OperationDraft>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Toolboxes.operations");
  const anchor = (field: string) => fieldAnchorId(`${prefix}.${field}`);
  const [showParametersJson, setShowParametersJson] = useState(false);
  const [showFixedJson, setShowFixedJson] = useState(false);

  const parametersParsed = useMemo(
    () => parseJsonText(operation.parameters),
    [operation.parameters],
  );
  const parametersFlat = parametersParsed.ok
    ? flatParameters(parametersParsed.value)
    : undefined;
  const parametersJson =
    showParametersJson || !parametersParsed.ok || parametersFlat === undefined;

  const parsedPairs = useMemo(
    () => fixedQueryPairs(operation.fixedQuery),
    [operation.fixedQuery],
  );
  const [pairDraft, setPairDraft] = useState<{
    source: string;
    rows: PairRow[];
  }>(() => ({ source: operation.fixedQuery, rows: parsedPairs ?? [] }));
  const pairs =
    pairDraft.source === operation.fixedQuery
      ? pairDraft.rows
      : (parsedPairs ?? []);
  const fixedJson = showFixedJson || parsedPairs === undefined;

  function changePairs(next: PairRow[]) {
    const text = fixedQueryText(next);
    setPairDraft({ source: text, rows: next });
    onChange({ fixedQuery: text });
  }

  function toggleFixedJson() {
    if (fixedJson) {
      const parsed = fixedQueryPairs(operation.fixedQuery);
      if (parsed === undefined) return;
      setPairDraft({ source: operation.fixedQuery, rows: parsed });
      setShowFixedJson(false);
      return;
    }
    setShowFixedJson(true);
  }

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center" gap="sm" wrap="wrap">
        <StatusBadge kind="risk" value={operation.risk} />
        <Button
          type="button"
          variant="subtle"
          color="red"
          size="xs"
          leftSection={<IconTrash size={14} aria-hidden />}
          onClick={onRemove}
          disabled={readOnly}
          aria-label={t("remove", { name: fallbackName })}
        >
          {t("removeButton")}
        </Button>
      </Group>

      <OperationSection title={t("sections.basics")}>
        <TextInput
          id={anchor("name")}
          label={t("fields.name")}
          value={operation.name}
          onChange={(event) => onChange({ name: event.currentTarget.value })}
          error={issues.name}
          required
          readOnly={readOnly}
          autoComplete="off"
        />
        <Textarea
          id={anchor("description")}
          label={t("fields.description")}
          value={operation.description}
          onChange={(event) =>
            onChange({ description: event.currentTarget.value })
          }
          error={issues.description}
          minRows={2}
          required
          readOnly={readOnly}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            id={anchor("method")}
            label={t("fields.method")}
            data={[...METHODS]}
            value={operation.method}
            onChange={(value) => {
              if (value && (METHODS as readonly string[]).includes(value)) {
                onChange({ method: value as Toolbox.HttpMethod });
              }
            }}
            error={issues.method}
            allowDeselect={false}
            disabled={readOnly}
            comboboxProps={{ withinPortal: true }}
          />
          <TextInput
            id={anchor("path")}
            label={t("fields.path")}
            placeholder={t("fields.pathPlaceholder")}
            description={t("fields.pathHint")}
            value={operation.path}
            onChange={(event) => onChange({ path: event.currentTarget.value })}
            error={issues.path}
            required
            readOnly={readOnly}
            autoComplete="off"
          />
        </SimpleGrid>
        <TextInput
          id={anchor("category")}
          label={t("fields.category")}
          placeholder={t("fields.categoryPlaceholder")}
          description={t("fields.categoryHint")}
          value={operation.category}
          onChange={(event) =>
            onChange({ category: event.currentTarget.value })
          }
          error={issues.category}
          readOnly={readOnly}
          autoComplete="off"
        />
      </OperationSection>

      <OperationSection title={t("sections.risk")}>
        <Text size="sm" c="dimmed">
          {t("risk.description")}
        </Text>
        <SegmentedControl
          id={anchor("risk")}
          aria-label={t("sections.risk")}
          aria-describedby={issues.risk ? `${anchor("risk")}-error` : undefined}
          data={RISKS.map((risk) => ({
            value: risk,
            label: t(`risk.${risk}`),
          }))}
          value={operation.risk}
          onChange={(value) => {
            if ((RISKS as readonly string[]).includes(value)) {
              onChange({ risk: value as Toolbox.Risk });
            }
          }}
          disabled={readOnly}
          fullWidth
        />
        {issues.risk && (
          <Text id={`${anchor("risk")}-error`} size="sm" c="red" role="alert">
            {issues.risk}
          </Text>
        )}
        <Text size="sm">{t(`risk.effects.${operation.risk}`)}</Text>
        <Group gap="xs">
          <Text size="sm">{t("risk.permissionDefault")}</Text>
          <StatusBadge
            kind="permission"
            value={permissionDefault(operation.risk)}
          />
        </Group>
        {operation.risk === "destructive" && (
          <Text size="sm" c="dimmed">
            {t("risk.neverRemembered")}
          </Text>
        )}
      </OperationSection>

      <OperationSection title={t("sections.parameters")}>
        <Text size="sm" c="dimmed">
          {t("parameters.hint")}
        </Text>
        {parametersFlat !== undefined && (
          <Button
            type="button"
            variant="subtle"
            size="xs"
            w="fit-content"
            onClick={() => setShowParametersJson((value) => !value)}
          >
            {parametersJson ? t("parameters.rows") : t("parameters.advanced")}
          </Button>
        )}
        {parametersJson ? (
          <JsonField
            id={anchor("parameters")}
            label={t("parameters.jsonLabel")}
            description={t("parameters.hint")}
            value={operation.parameters}
            onChange={(value) => onChange({ parameters: value })}
            error={issues.parameters}
            disabled={readOnly}
          />
        ) : (
          <SchemaParamsEditor
            id={anchor("parameters")}
            label={t("parameters.title")}
            description={t("parameters.hint")}
            value={parametersParsed.ok ? parametersParsed.value : undefined}
            onChange={(value) =>
              onChange({ parameters: JSON.stringify(value, null, 2) })
            }
            error={issues.parameters}
            disabled={readOnly}
          />
        )}
      </OperationSection>

      <OperationSection title={t("sections.fixedQuery")}>
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Text size="sm" c="dimmed">
            {t("fixedQuery.description")}
          </Text>
          {parsedPairs !== undefined && (
            <Button
              type="button"
              variant="subtle"
              size="xs"
              onClick={toggleFixedJson}
            >
              {fixedJson ? t("fixedQuery.useRows") : t("fixedQuery.editJson")}
            </Button>
          )}
        </Group>
        {fixedJson ? (
          <JsonField
            id={anchor("fixed.query")}
            label={t("fixedQuery.jsonLabel")}
            description={t("fixedQuery.description")}
            value={operation.fixedQuery}
            onChange={(value) => onChange({ fixedQuery: value })}
            error={issues["fixed.query"]}
            minRows={4}
            disabled={readOnly}
          />
        ) : (
          <PairsEditor
            id={anchor("fixed.query")}
            label={t("fixedQuery.title")}
            value={pairs}
            onChange={changePairs}
            error={issues["fixed.query"]}
            disabled={readOnly}
          />
        )}
      </OperationSection>

      <OperationSection title={t("sections.response")}>
        <TagsInput
          id={anchor("response.select")}
          label={t("response.select")}
          description={t("response.selectHint")}
          value={splitList(operation.select)}
          onChange={(values) => onChange({ select: values.join(", ") })}
          error={issues["response.select"]}
          clearable
          disabled={readOnly}
        />
        <NumberInput
          id={anchor("response.maxBytes")}
          label={t("response.maxBytes")}
          description={t("response.maxBytesHint")}
          placeholder={t("response.maxBytesPlaceholder")}
          value={operation.maxBytes}
          onChange={(maxBytes) => onChange({ maxBytes })}
          min={1}
          max={1_000_000}
          allowDecimal={false}
          allowNegative={false}
          error={issues["response.maxBytes"]}
          disabled={readOnly}
        />
      </OperationSection>
    </Stack>
  );
}
