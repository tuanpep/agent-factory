"use client";

import {
  Alert,
  Badge,
  Box,
  Button,
  Grid,
  Group,
  List,
  NavLink,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { MantineColor } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus, IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import {
  fieldAnchorId,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { StatusBadge } from "@/app/_components/status-badge";
import {
  issueRows,
  toIssues,
  type Issues,
  type PathLabelOptions,
} from "@/app/_lib/issues";
import { OperationEditor } from "./operation-editor";
import { OpenApiImportModal } from "./openapi-import";
import classes from "./operations-panel.module.css";
import {
  formatOperationSelection,
  hasOperationIssues,
  newOperation,
  operationIssues,
  operationIssuesOnly,
  operationSourceEntries,
  parseOperationSelection,
  type ApiSourceDraft,
  type OperationDraft,
  type OperationSelection,
  type OperationSourceEntry,
  type SourceDraft,
} from "../../_lib/toolbox-form";

const METHOD_COLORS: Record<Toolbox.HttpMethod, MantineColor> = {
  GET: "blue",
  POST: "green",
  PUT: "orange",
  PATCH: "yellow",
  DELETE: "red",
};

export function OperationsPanel({
  sources,
  issues,
  validation,
  labels,
  readOnly,
  selected,
  toolboxID,
  expectedDraftVersion,
  revision,
  dirty,
  onSelect,
  onChange,
  onImported,
  onConflict,
}: {
  sources: SourceDraft[];
  issues: Issues;
  validation?: Toolbox.Validation;
  labels: PathLabelOptions;
  readOnly: boolean;
  selected?: string;
  toolboxID?: string;
  expectedDraftVersion?: number;
  revision?: string;
  dirty: boolean;
  onSelect: (value: string | undefined) => void;
  onChange: (sources: SourceDraft[]) => void;
  onImported: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes");
  const localizedLabels = useFieldLabels(labels);
  const propSelection = parseOperationSelection(selected);
  const [localSelection, setLocalSelection] = useState<{
    selected: string | undefined;
    selection: OperationSelection | undefined;
  }>(() => ({ selected, selection: propSelection }));
  const [pickedSourceId, setPickedSourceId] = useState<string>();
  const [importOpen, setImportOpen] = useState(false);

  function changeLocalSelection(selection: OperationSelection | undefined) {
    setLocalSelection({ selected, selection });
  }

  const currentSelection =
    localSelection.selected === selected
      ? localSelection.selection
      : propSelection;
  const apiSources = useMemo(() => operationSourceEntries(sources), [sources]);
  const activeSelection =
    currentSelection &&
    apiSources.some((entry) => entry.index === currentSelection.source)
      ? currentSelection
      : undefined;
  const activeEntry =
    (activeSelection
      ? apiSources.find((entry) => entry.index === activeSelection.source)
      : undefined) ??
    apiSources.find((entry) => entry.source.id === pickedSourceId) ??
    apiSources[0];
  const activeSource = activeEntry?.source;
  const activeSourceIndex = activeEntry?.index;
  const operationCount = activeSource?.operations.length ?? 0;
  const selectedOperationIndex =
    activeSource &&
    activeSelection &&
    activeSelection.source === activeSourceIndex &&
    activeSelection.operation < operationCount
      ? activeSelection.operation
      : operationCount > 0
        ? 0
        : undefined;
  const selectedOperation =
    activeSource && selectedOperationIndex !== undefined
      ? activeSource.operations[selectedOperationIndex]
      : undefined;

  const combinedIssues = useMemo<Issues>(
    () => ({
      ...issues,
      ...(validation && !validation.ok ? toIssues(validation.errors) : {}),
    }),
    [issues, validation],
  );
  const operationIssueSummary = useMemo(
    () => operationIssuesOnly(combinedIssues),
    [combinedIssues],
  );
  const summaryRows = useMemo(
    () => issueRows(operationIssueSummary, localizedLabels),
    [operationIssueSummary, localizedLabels],
  );
  const selectedIssues: Issues =
    activeSourceIndex !== undefined && selectedOperationIndex !== undefined
      ? operationIssues(
          combinedIssues,
          activeSourceIndex,
          selectedOperationIndex,
        )
      : {};

  const sourceLabel = (entry: OperationSourceEntry) =>
    entry.source.name.trim() ||
    t("sources.untitled", { count: entry.index + 1 });
  const operationLabel = (operation: OperationDraft, index: number) =>
    operation.name.trim() || t("operations.untitled", { count: index + 1 });

  const importSource = sources[0]?.type === "api" ? sources[0] : undefined;
  const importReason = readOnly
    ? t("editor.ownerHint")
    : !toolboxID || dirty
      ? t("operations.import.saveFirst")
      : !importSource
        ? t("operations.import.needApiFirst")
        : undefined;

  function updateSource(index: number, patch: Partial<ApiSourceDraft>) {
    onChange(
      sources.map((source, at) =>
        at === index && source.type !== "native"
          ? ({ ...source, ...patch } as SourceDraft)
          : source,
      ),
    );
  }

  function selectOperation(sourceIndex: number, operationIndex: number) {
    const selection = { source: sourceIndex, operation: operationIndex };
    changeLocalSelection(selection);
    onSelect(formatOperationSelection(selection));
  }

  function selectSource(sourceIndex: number) {
    const entry = apiSources.find((item) => item.index === sourceIndex);
    if (!entry) return;
    setPickedSourceId(entry.source.id);
    if (entry.source.operations.length > 0) {
      selectOperation(entry.index, 0);
      return;
    }
    changeLocalSelection(undefined);
    onSelect(undefined);
  }

  const sourceIsOpenApi = activeSource?.type === "openapi";
  const editorReadOnly = readOnly || sourceIsOpenApi;

  function addOperation() {
    if (editorReadOnly || !activeSource || activeSourceIndex === undefined) {
      return;
    }
    const operations = [
      ...activeSource.operations,
      newOperation(activeSource.operations),
    ];
    const selection = {
      source: activeSourceIndex,
      operation: operations.length - 1,
    };
    updateSource(activeSourceIndex, { operations });
    changeLocalSelection(selection);
    onSelect(formatOperationSelection(selection));
  }

  function updateOperation(patch: Partial<OperationDraft>) {
    if (
      activeSourceIndex === undefined ||
      selectedOperationIndex === undefined ||
      !activeSource
    ) {
      return;
    }
    updateSource(activeSourceIndex, {
      operations: activeSource.operations.map((operation, index) =>
        index === selectedOperationIndex
          ? { ...operation, ...patch }
          : operation,
      ),
    });
  }

  function removeOperation() {
    if (
      editorReadOnly ||
      activeSourceIndex === undefined ||
      selectedOperationIndex === undefined ||
      !activeSource
    ) {
      return;
    }
    const remaining = activeSource.operations.filter(
      (_, index) => index !== selectedOperationIndex,
    );
    updateSource(activeSourceIndex, { operations: remaining });
    if (remaining.length === 0) {
      changeLocalSelection(undefined);
      onSelect(undefined);
      return;
    }
    const nextIndex = Math.min(selectedOperationIndex, remaining.length - 1);
    selectOperation(activeSourceIndex, nextIndex);
  }

  return (
    <FormSection id="operations" title={t("operations.title")}>
      {apiSources.length === 0 ? (
        <Stack gap={4} py="md">
          <Text fw={600}>{t("operations.noApiSourcesTitle")}</Text>
          <Text size="sm" c="dimmed">
            {t("operations.noApiSources")}
          </Text>
        </Stack>
      ) : (
        <Stack gap="md">
          {apiSources.length > 1 && (
            <Select
              label={t("operations.sourceSelect")}
              data={apiSources.map((entry) => ({
                value: String(entry.index),
                label: sourceLabel(entry),
              }))}
              value={
                activeSourceIndex === undefined
                  ? null
                  : String(activeSourceIndex)
              }
              onChange={(value) => {
                if (value === null) return;
                const index = Number(value);
                if (Number.isInteger(index)) selectSource(index);
              }}
              allowDeselect={false}
              maw={360}
              comboboxProps={{ withinPortal: true }}
            />
          )}
          {summaryRows.length > 0 && (
            <Alert color="red" title={t("operations.issuesTitle")} role="alert">
              <List size="sm">
                {summaryRows.map((row) => (
                  <List.Item key={row.path}>
                    {row.label}: {row.message}
                  </List.Item>
                ))}
              </List>
            </Alert>
          )}
          <Grid gap="lg" align="flex-start">
            <Grid.Col span={{ base: 12, lg: 5 }}>
              <Box className={classes.sidebar}>
                <Stack gap="sm">
                  <Group gap="xs" wrap="wrap">
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      leftSection={<IconPlus size={16} aria-hidden />}
                      onClick={addOperation}
                      disabled={editorReadOnly}
                    >
                      {t("operations.add")}
                    </Button>
                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      leftSection={<IconUpload size={16} aria-hidden />}
                      onClick={() => setImportOpen(true)}
                      disabled={importReason !== undefined}
                      title={importReason}
                    >
                      {t("operations.import.open")}
                    </Button>
                  </Group>
                  {!activeSource || operationCount === 0 ? (
                    <Text size="sm" c="dimmed">
                      {t("operations.empty")}
                    </Text>
                  ) : (
                    <Stack gap={4} role="list">
                      {activeSource.operations.map((operation, index) => {
                        const name = operationLabel(operation, index);
                        const active = index === selectedOperationIndex;
                        const hasError =
                          activeSourceIndex !== undefined &&
                          hasOperationIssues(
                            combinedIssues,
                            activeSourceIndex,
                            index,
                          );
                        return (
                          <Box key={index} role="listitem">
                            <NavLink
                              component="button"
                              type="button"
                              active={active}
                              onClick={() =>
                                selectOperation(activeSourceIndex ?? 0, index)
                              }
                              aria-current={active ? "true" : undefined}
                              label={name}
                              description={
                                <span
                                  id={`operation-path-${index}`}
                                  aria-hidden
                                >
                                  {operation.path}
                                </span>
                              }
                              aria-describedby={`operation-path-${index}`}
                              className={`studio-touch ${classes.operation}`}
                              leftSection={
                                <Badge
                                  variant="light"
                                  color={METHOD_COLORS[operation.method]}
                                  size="sm"
                                >
                                  {operation.method}
                                </Badge>
                              }
                              rightSection={
                                <Group gap={4} wrap="nowrap">
                                  <StatusBadge
                                    kind="risk"
                                    value={operation.risk}
                                  />
                                  {hasError && (
                                    <Box
                                      component="span"
                                      role="img"
                                      aria-label={t("operations.hasErrors")}
                                      style={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: "50%",
                                        background:
                                          "var(--mantine-color-red-6)",
                                        display: "inline-block",
                                        flexShrink: 0,
                                      }}
                                    />
                                  )}
                                </Group>
                              }
                            />
                          </Box>
                        );
                      })}
                    </Stack>
                  )}
                </Stack>
              </Box>
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 7 }}>
              {activeSource &&
              activeSourceIndex !== undefined &&
              selectedOperation &&
              selectedOperationIndex !== undefined ? (
                <Box
                  id={fieldAnchorId(
                    `sources.${activeSourceIndex}.operations.${selectedOperationIndex}`,
                  )}
                >
                  {sourceIsOpenApi && (
                    <Alert color="blue" mb="md">
                      <Text size="sm">{t("operations.openapiCurated")}</Text>
                    </Alert>
                  )}
                  <OperationEditor
                    key={`${activeSource.id}:${activeSourceIndex}:${selectedOperationIndex}:${operationCount}:${revision ?? ""}`}
                    operation={selectedOperation}
                    prefix={`sources.${activeSourceIndex}.operations.${selectedOperationIndex}`}
                    issues={selectedIssues}
                    readOnly={editorReadOnly}
                    fallbackName={operationLabel(
                      selectedOperation,
                      selectedOperationIndex,
                    )}
                    onChange={updateOperation}
                    onRemove={removeOperation}
                  />
                </Box>
              ) : (
                <Text size="sm" c="dimmed">
                  {t("operations.empty")}
                </Text>
              )}
            </Grid.Col>
          </Grid>
        </Stack>
      )}
      {importOpen && toolboxID && importSource && (
        <OpenApiImportModal
          opened={importOpen}
          onClose={() => setImportOpen(false)}
          toolboxID={toolboxID}
          expectedDraftVersion={expectedDraftVersion}
          targetSourceName={
            importSource.name.trim() || t("sources.untitled", { count: 1 })
          }
          onImported={onImported}
          onConflict={onConflict}
        />
      )}
    </FormSection>
  );
}
