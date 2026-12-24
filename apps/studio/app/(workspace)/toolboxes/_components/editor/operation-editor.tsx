"use client";

import {
  ActionIcon,
  Button,
  Checkbox,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  TagsInput,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus, IconTrash } from "@tabler/icons-react";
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
  type BindRowDraft,
  type OperationDraft,
} from "../../_lib/toolbox-form";

const METHODS: Toolbox.HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const RISKS: Toolbox.Risk[] = ["read", "write", "destructive"];
const BIND_LOCATIONS: Toolbox.BindLocation[] = [
  "path",
  "query",
  "header",
  "body",
  "form",
];
const BIND_STYLES: Toolbox.BindStyle[] = [
  "matrix",
  "label",
  "form",
  "simple",
  "spaceDelimited",
  "pipeDelimited",
  "deepObject",
];

function defaultBindRow(): BindRowDraft {
  return {
    argument: "",
    location: "query",
    name: "",
    pointer: "",
    style: "default",
    explode: "default",
  };
}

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
  const tComponents = useTranslations("Components");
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
        <TextInput
          id={anchor("title")}
          label={t("fields.title")}
          description={t("fields.titleHint")}
          value={operation.title ?? ""}
          onChange={(event) => onChange({ title: event.currentTarget.value })}
          error={issues.title}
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
          aria-label={t("sections.risk")}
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
          <Text size="sm" c="red" role="alert">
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

      <OperationSection title={t("sections.flags")}>
        <Checkbox
          id={anchor("idempotent")}
          label={t("flags.idempotent")}
          description={t("flags.idempotentHint")}
          checked={operation.idempotent === true}
          onChange={(event) =>
            onChange({ idempotent: event.currentTarget.checked })
          }
          disabled={readOnly}
        />
        <Checkbox
          id={anchor("deprecated")}
          label={t("flags.deprecated")}
          description={t("flags.deprecatedHint")}
          checked={operation.deprecated === true}
          onChange={(event) =>
            onChange({ deprecated: event.currentTarget.checked })
          }
          disabled={readOnly}
        />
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

      <OperationSection title={t("sections.bindings")}>
        <Text size="sm" c="dimmed">
          {t("bindings.hint")}
        </Text>
        {(operation.bind ?? []).length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("bindings.empty")}
          </Text>
        ) : (
          <Table.ScrollContainer
            type="native"
            minWidth={760}
            role="region"
            tabIndex={0}
            aria-label={tComponents("table.scrollRegion", {
              name: t("sections.bindings"),
            })}
          >
            <Table
              aria-label={t("sections.bindings")}
              verticalSpacing="xs"
              horizontalSpacing="xs"
            >
              <Table.Thead>
                <Table.Tr>
                  <Table.Th scope="col">{t("bindings.argument")}</Table.Th>
                  <Table.Th scope="col">{t("bindings.location")}</Table.Th>
                  <Table.Th scope="col">{t("bindings.name")}</Table.Th>
                  <Table.Th scope="col">{t("bindings.pointer")}</Table.Th>
                  <Table.Th scope="col">{t("bindings.style")}</Table.Th>
                  <Table.Th scope="col">{t("bindings.explode")}</Table.Th>
                  <Table.Th scope="col" aria-label={t("bindings.actions")} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(operation.bind ?? []).map((row, index) => {
                  const number = index + 1;
                  const rowError = (field: string) =>
                    issues[`bind.${row.argument.trim()}.${field}`] ??
                    issues[`bind.${row.argument.trim()}`];
                  const update = (patch: Partial<BindRowDraft>) =>
                    onChange({
                      bind: (operation.bind ?? []).map((item, at) =>
                        at === index ? { ...item, ...patch } : item,
                      ),
                    });
                  return (
                    <Table.Tr key={index}>
                      <Table.Td>
                        <TextInput
                          aria-label={t("bindings.argumentLabel", {
                            count: number,
                          })}
                          placeholder={t("bindings.argumentPlaceholder")}
                          value={row.argument}
                          onChange={(event) =>
                            update({ argument: event.currentTarget.value })
                          }
                          error={issues.bind}
                          readOnly={readOnly}
                          size="xs"
                        />
                      </Table.Td>
                      <Table.Td>
                        <Select
                          aria-label={t("bindings.locationLabel", {
                            count: number,
                          })}
                          data={[...BIND_LOCATIONS]}
                          value={row.location}
                          onChange={(value) => {
                            if (
                              value &&
                              (BIND_LOCATIONS as readonly string[]).includes(
                                value,
                              )
                            ) {
                              update({
                                location: value as Toolbox.BindLocation,
                              });
                            }
                          }}
                          error={rowError("in")}
                          allowDeselect={false}
                          disabled={readOnly}
                          size="xs"
                          comboboxProps={{ withinPortal: true }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <TextInput
                          aria-label={t("bindings.nameLabel", {
                            count: number,
                          })}
                          placeholder={t("bindings.namePlaceholder")}
                          value={row.name}
                          onChange={(event) =>
                            update({ name: event.currentTarget.value })
                          }
                          error={rowError("name")}
                          readOnly={readOnly}
                          size="xs"
                        />
                      </Table.Td>
                      <Table.Td>
                        <TextInput
                          aria-label={t("bindings.pointerLabel", {
                            count: number,
                          })}
                          placeholder={t("bindings.pointerPlaceholder")}
                          value={row.pointer}
                          onChange={(event) =>
                            update({ pointer: event.currentTarget.value })
                          }
                          error={rowError("pointer")}
                          readOnly={readOnly}
                          size="xs"
                        />
                      </Table.Td>
                      <Table.Td>
                        <Select
                          aria-label={t("bindings.styleLabel", {
                            count: number,
                          })}
                          data={[
                            { value: "default", label: t("bindings.default") },
                            ...BIND_STYLES.map((style) => ({
                              value: style,
                              label: style,
                            })),
                          ]}
                          value={row.style}
                          onChange={(value) => {
                            if (value === null) return;
                            if (
                              value === "default" ||
                              (BIND_STYLES as readonly string[]).includes(value)
                            ) {
                              update({
                                style: value as BindRowDraft["style"],
                              });
                            }
                          }}
                          allowDeselect={false}
                          disabled={readOnly}
                          size="xs"
                          comboboxProps={{ withinPortal: true }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <Select
                          aria-label={t("bindings.explodeLabel", {
                            count: number,
                          })}
                          data={[
                            { value: "default", label: t("bindings.default") },
                            { value: "true", label: t("bindings.true") },
                            { value: "false", label: t("bindings.false") },
                          ]}
                          value={row.explode}
                          onChange={(value) => {
                            if (
                              value === "default" ||
                              value === "true" ||
                              value === "false"
                            ) {
                              update({ explode: value });
                            }
                          }}
                          allowDeselect={false}
                          disabled={readOnly}
                          size="xs"
                          comboboxProps={{ withinPortal: true }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          size="lg"
                          aria-label={t("bindings.remove", { count: number })}
                          onClick={() =>
                            onChange({
                              bind: (operation.bind ?? []).filter(
                                (_, at) => at !== index,
                              ),
                            })
                          }
                          disabled={readOnly}
                        >
                          <IconTrash size={16} aria-hidden />
                        </ActionIcon>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        <Button
          type="button"
          variant="default"
          size="xs"
          w="fit-content"
          leftSection={<IconPlus size={14} aria-hidden />}
          onClick={() =>
            onChange({ bind: [...(operation.bind ?? []), defaultBindRow()] })
          }
          disabled={readOnly}
        >
          {t("bindings.add")}
        </Button>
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

      <OperationSection title={t("sections.output")}>
        <JsonField
          id={anchor("output.schema")}
          label={t("output.schema")}
          description={t("output.schemaHint")}
          value={operation.outputSchema ?? ""}
          onChange={(value) => onChange({ outputSchema: value })}
          error={issues["output.schema"]}
          minRows={4}
          disabled={readOnly}
        />
        <TagsInput
          id={anchor("output.select")}
          label={t("output.select")}
          description={t("output.selectHint")}
          value={splitList(operation.outputSelect ?? "")}
          onChange={(values) => onChange({ outputSelect: values.join(", ") })}
          error={issues["output.select"]}
          clearable
          disabled={readOnly}
        />
      </OperationSection>

      <OperationSection title={t("sections.examples")}>
        <JsonField
          id={anchor("examples")}
          label={t("examples.label")}
          description={t("examples.hint")}
          value={operation.examples ?? ""}
          onChange={(value) => onChange({ examples: value })}
          error={issues.examples}
          minRows={4}
          disabled={readOnly}
        />
      </OperationSection>
    </Stack>
  );
}
