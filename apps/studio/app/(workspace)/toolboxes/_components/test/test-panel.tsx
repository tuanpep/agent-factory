"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import {
  fieldAnchorId,
  useFieldLabels,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { JsonField } from "@/app/_components/json-field";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { issueRows, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { SavedTestsSection } from "./saved-cases";
import {
  apiOperationEntries,
  argumentsFromForm,
  flatParameters,
  initialTestInputs,
  parseJsonText,
  parseTestArguments,
  testFingerprint,
  type ApiOperationEntry,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";

type TestFailure = { message: string; issues: Issues };

type PendingPreview = {
  operation: string;
  arguments: Record<string, unknown>;
  fingerprint: string;
  result: Toolbox.TestResult;
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatBody(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function RequestDetails({ request }: { request: Toolbox.TestRequest }) {
  const t = useTranslations("Toolboxes.test");
  const headers = Object.entries(request.headers);
  return (
    <Stack gap={4}>
      <Text size="sm">
        <Text span fw={600}>
          {t("request.method")}:
        </Text>{" "}
        <Text span ff="monospace">
          {request.method} {request.url}
        </Text>
      </Text>
      <Text size="sm" fw={600}>
        {t("request.headers")}
      </Text>
      {headers.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("request.noHeaders")}
        </Text>
      ) : (
        headers.map(([name, value]) => (
          <Text
            key={name}
            size="sm"
            ff="monospace"
            style={{ wordBreak: "break-word" }}
          >
            {name}: {value}
          </Text>
        ))
      )}
      {request.body !== undefined && (
        <>
          <Text size="sm" fw={600}>
            {t("request.body")}
          </Text>
          <Text
            component="pre"
            size="sm"
            ff="monospace"
            style={{
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              margin: 0,
            }}
          >
            {formatBody(request.body)}
          </Text>
        </>
      )}
    </Stack>
  );
}

function TestOperationBody({
  toolboxID,
  draft,
  selectedEntry,
  disabledReason,
}: {
  toolboxID?: string;
  draft: ToolboxDraft;
  selectedEntry: ApiOperationEntry;
  disabledReason?: string;
}) {
  const t = useTranslations("Toolboxes");
  const labels = useFieldLabels();
  const action = useAction();
  const parametersText = selectedEntry.operation.parameters;
  const parametersParsed = useMemo(
    () => parseJsonText(parametersText),
    [parametersText],
  );
  const params = useMemo(
    () =>
      parametersParsed.ok ? flatParameters(parametersParsed.value) : undefined,
    [parametersParsed],
  );
  const structured = params !== undefined;
  const [inputs, setInputs] = useState<Record<string, string>>(() =>
    initialTestInputs(params ?? []),
  );
  const [argumentsText, setArgumentsText] = useState("{}");
  const [argIssues, setArgIssues] = useState<Issues>({});
  const [argumentError, setArgumentError] = useState<string>();
  const [failure, setFailure] = useState<TestFailure>();
  const [preview, setPreview] = useState<PendingPreview>();
  const [result, setResult] = useState<Toolbox.TestResult>();
  const controlsDisabled = disabledReason !== undefined;
  const effectiveName = selectedEntry.operation.name;

  const formKey = structured ? JSON.stringify(inputs) : argumentsText.trim();
  const currentFingerprint = testFingerprint(draft, effectiveName, formKey);
  const previewCurrent =
    preview !== undefined &&
    preview.fingerprint === currentFingerprint &&
    preview.operation === effectiveName;
  const previewStale = preview !== undefined && !previewCurrent;

  function updateInput(name: string, value: string) {
    setInputs((current) => ({ ...current, [name]: value }));
    setArgIssues((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => key !== name),
      ),
    );
  }

  function handleArgumentsText(value: string) {
    setArgumentsText(value);
    setArgumentError(undefined);
  }

  function cancelPreview() {
    setPreview(undefined);
    setFailure(undefined);
  }

  async function runTest() {
    if (!toolboxID || disabledReason || action.pending) return;
    let args: Record<string, unknown>;
    let form: string;
    if (structured) {
      const converted = argumentsFromForm(params ?? [], inputs);
      if ("issues" in converted) {
        setArgIssues(converted.issues);
        setArgumentError(undefined);
        setFailure(undefined);
        return;
      }
      setArgIssues({});
      args = converted.arguments;
      form = JSON.stringify(inputs);
    } else {
      const parsed = parseTestArguments(argumentsText);
      if ("error" in parsed) {
        setArgumentError(t(`test.argumentErrors.${parsed.error}`));
        setFailure(undefined);
        return;
      }
      setArgumentError(undefined);
      args = parsed.arguments;
      form = argumentsText.trim();
    }
    setFailure(undefined);
    setResult(undefined);
    setPreview(undefined);
    const fingerprint = testFingerprint(draft, effectiveName, form);
    const done = await action.runDetailed(() =>
      client.toolbox.test(toolboxID, {
        operation: effectiveName,
        arguments: args,
      }),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setFailure({ message: mapped.message, issues: mapped.issues });
      return;
    }
    if (done.value.confirmationRequired && done.value.confirmationToken) {
      setPreview({
        operation: effectiveName,
        arguments: args,
        fingerprint,
        result: done.value,
      });
      return;
    }
    setResult(done.value);
  }

  async function confirmTest() {
    if (!preview || !previewCurrent || !toolboxID || action.pending) return;
    const token = preview.result.confirmationToken;
    if (!token) return;
    const done = await action.runDetailed(() =>
      client.toolbox.test(toolboxID, {
        operation: preview.operation,
        arguments: preview.arguments,
        confirm: true,
        confirmationToken: token,
      }),
    );
    setPreview(undefined);
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setFailure({ message: mapped.message, issues: mapped.issues });
      return;
    }
    setFailure(undefined);
    setResult(done.value);
  }

  return (
    <Stack gap="md">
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
                    updateInput(
                      param.name,
                      event.currentTarget.checked ? "true" : "false",
                    )
                  }
                  error={error}
                  disabled={controlsDisabled || action.pending}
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
                    updateInput(
                      param.name,
                      typeof value === "number" || typeof value === "bigint"
                        ? String(value)
                        : value,
                    )
                  }
                  allowDecimal={param.type === "number"}
                  allowNegative
                  error={error}
                  disabled={controlsDisabled || action.pending}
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
                  updateInput(param.name, event.currentTarget.value)
                }
                error={error}
                disabled={controlsDisabled || action.pending}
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
          onChange={handleArgumentsText}
          error={argumentError}
          disabled={controlsDisabled || action.pending}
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

      {failure && (
        <Alert color="red" title={t("test.errorTitle")} role="alert">
          <Stack gap={4}>
            <Text size="sm">{failure.message}</Text>
            {Object.keys(failure.issues).length > 0 && (
              <List size="sm">
                {issueRows(failure.issues, labels).map((row) => (
                  <List.Item key={row.path}>
                    {row.label}: {row.message}
                  </List.Item>
                ))}
              </List>
            )}
          </Stack>
        </Alert>
      )}

      {previewStale && (
        <Alert color="yellow" role="status">
          <Text size="sm">{t("test.previewStale")}</Text>
        </Alert>
      )}

      {previewCurrent && preview && (
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text fw={600} size="sm">
                {t("test.previewTitle")}
              </Text>
              <StatusBadge kind="risk" value={selectedEntry.operation.risk} />
            </Group>
            <Text size="sm" c="dimmed">
              {t("test.preview.hint")}
            </Text>
            <RequestDetails request={preview.result.request} />
            <Group gap="sm">
              <Button
                type="button"
                onClick={() => void confirmTest()}
                loading={action.pending}
                disabled={action.pending}
              >
                {t("test.confirm")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={cancelPreview}
                disabled={action.pending}
              >
                {t("test.cancel")}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}

      <Group gap="sm" align="center" wrap="wrap">
        <Button
          type="button"
          onClick={() => void runTest()}
          loading={action.pending && preview === undefined}
          disabled={controlsDisabled || action.pending}
          title={disabledReason}
        >
          {t("test.run")}
        </Button>
      </Group>

      {result && (
        <Card withBorder padding="sm" radius="sm">
          <Stack gap="sm">
            <Group justify="space-between" align="center" wrap="wrap">
              <Text fw={600} size="sm">
                {t("test.result.title")}
              </Text>
              <Badge variant="light" color={result.passed ? "green" : "red"}>
                {result.passed
                  ? t("test.result.passed")
                  : t("test.result.failed")}
              </Badge>
            </Group>
            <Text size="sm" fw={500}>
              {result.operation}
            </Text>
            <RequestDetails request={result.request} />
            {result.output !== undefined && (
              <>
                <Text size="sm" fw={600}>
                  {t("test.result.output")}
                </Text>
                <Text
                  component="pre"
                  size="sm"
                  ff="monospace"
                  style={{
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    margin: 0,
                  }}
                >
                  {result.output}
                </Text>
              </>
            )}
            {result.error !== undefined && (
              <Alert color="red" title={t("test.result.error")} role="alert">
                <Text
                  component="pre"
                  size="sm"
                  ff="monospace"
                  style={{
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    margin: 0,
                  }}
                >
                  {result.error}
                </Text>
              </Alert>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

export function TestPanel({
  toolboxID,
  draft,
  lastTest,
  canManage,
  dirty,
  issues,
  onTestsChange,
}: {
  toolboxID?: string;
  draft: ToolboxDraft;
  lastTest: Toolbox.TestRecord | null;
  canManage: boolean;
  dirty: boolean;
  issues?: Issues;
  onTestsChange?: (tests: Toolbox.TestCase[]) => void;
}) {
  const t = useTranslations("Toolboxes");
  const locale = useLocale();
  const [selectedName, setSelectedName] = useState<string>();

  const entries = useMemo(
    () => apiOperationEntries(draft.sources),
    [draft.sources],
  );
  const operations = useMemo(
    () => [
      ...new Set(
        entries
          .map((entry) => entry.operation.name)
          .filter((name) => name.trim() !== ""),
      ),
    ],
    [entries],
  );
  const selectedEntry =
    entries.find((entry) => entry.operation.name === selectedName) ??
    entries[0];
  const multipleSources = new Set(entries.map((entry) => entry.index)).size > 1;
  const sourceLabel = (index: number, name: string) =>
    name.trim() || t("sources.untitled", { count: index + 1 });
  const disabledReason = !toolboxID
    ? t("test.saveFirst")
    : !canManage
      ? t("editor.ownerHint")
      : dirty
        ? t("test.saveFirst")
        : !selectedEntry
          ? t("test.noOperations")
          : undefined;

  return (
    <FormSection
      id="test"
      title={t("test.title")}
      description={t("test.description")}
    >
      {!selectedEntry ? (
        <Text size="sm" c="dimmed">
          {t("test.noOperations")}
        </Text>
      ) : (
        <Stack gap="md">
          {disabledReason && (
            <Alert color="yellow" role="status">
              <Text size="sm">{disabledReason}</Text>
            </Alert>
          )}
          <Group align="flex-end" gap="sm" wrap="wrap">
            <Select
              label={t("test.operation")}
              data={entries.map((entry) => ({
                value: entry.operation.name,
                label: multipleSources
                  ? `${sourceLabel(entry.index, entry.source.name)} / ${
                      entry.operation.name ||
                      t("operations.untitled", {
                        count: entry.operationIndex + 1,
                      })
                    }`
                  : entry.operation.name ||
                    t("operations.untitled", {
                      count: entry.operationIndex + 1,
                    }),
              }))}
              value={selectedEntry.operation.name || null}
              onChange={(value) => {
                if (value !== null) setSelectedName(value);
              }}
              allowDeselect={false}
              maw={420}
              comboboxProps={{ withinPortal: true }}
            />
            <Group gap="xs" pb={6} wrap="wrap">
              <StatusBadge kind="risk" value={selectedEntry.operation.risk} />
              {multipleSources && (
                <Text size="sm" c="dimmed">
                  {sourceLabel(selectedEntry.index, selectedEntry.source.name)}
                </Text>
              )}
            </Group>
          </Group>

          <TestOperationBody
            key={`${selectedEntry.index}:${selectedEntry.operationIndex}:${selectedEntry.operation.name}:${selectedEntry.operation.parameters}`}
            toolboxID={toolboxID}
            draft={draft}
            selectedEntry={selectedEntry}
            disabledReason={disabledReason}
          />
        </Stack>
      )}

      {onTestsChange && (
        <SavedTestsSection
          toolboxID={toolboxID}
          tests={draft.tests ?? []}
          operations={operations}
          readOnly={!canManage}
          issues={issues}
          runDisabledReason={
            !toolboxID
              ? t("test.saveFirst")
              : !canManage
                ? t("editor.ownerHint")
                : dirty
                  ? t("test.saveFirst")
                  : undefined
          }
          onChange={onTestsChange}
        />
      )}

      <Stack gap="sm">
        <Text fw={600} size="sm">
          {t("test.lastTest.title")}
        </Text>
        {lastTest ? (
          <Card withBorder padding="sm" radius="sm">
            <Stack gap={4}>
              <Group justify="space-between" align="center" wrap="wrap">
                <Badge
                  variant="light"
                  color={lastTest.passed ? "green" : "red"}
                >
                  {lastTest.passed
                    ? t("test.result.passed")
                    : t("test.result.failed")}
                </Badge>
                <Text
                  size="xs"
                  c="dimmed"
                  component="time"
                  dateTime={lastTest.createdAt}
                >
                  {formatDate(lastTest.createdAt, locale)}
                </Text>
              </Group>
              <Text size="sm" fw={500}>
                {lastTest.operation} ·{" "}
                {t("test.lastTest.version", { version: lastTest.version })}
              </Text>
              <Text size="sm" ff="monospace">
                {lastTest.result.request.method} {lastTest.result.request.url}
              </Text>
              {lastTest.result.error && (
                <Text size="sm" c="red">
                  {lastTest.result.error}
                </Text>
              )}
            </Stack>
          </Card>
        ) : (
          <Text size="sm" c="dimmed">
            {t("test.lastTest.none")}
          </Text>
        )}
      </Stack>
    </FormSection>
  );
}
