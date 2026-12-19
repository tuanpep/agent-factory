"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  List,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { JsonField } from "@/app/_components/json-field";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import {
  argumentsText,
  assertionsText,
  emptyTestCase,
  evaluateCaseResult,
  parseArgumentsJson,
  parseAssertionsJson,
} from "../../_lib/saved-tests";

type CaseResult = {
  passed: boolean;
  failures: string[];
  output?: string;
};

type Fixture = {
  operation: string;
  arguments: unknown;
  request: Toolbox.TestRequest;
  output?: string;
  error?: string;
  passed: boolean;
  recordedAt: string;
};

type PendingPreview = {
  index: number;
  operation: string;
  arguments: Record<string, unknown>;
  token: string;
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function SavedCaseCard({
  index,
  testCase,
  operations,
  readOnly,
  issues,
  runDisabledReason,
  running,
  result,
  preview,
  onChange,
  onRemove,
  onRun,
  onConfirm,
  onCancelPreview,
}: {
  index: number;
  testCase: Toolbox.TestCase;
  operations: readonly string[];
  readOnly: boolean;
  issues?: Issues;
  runDisabledReason?: string;
  running: boolean;
  result?: CaseResult;
  preview?: PendingPreview;
  onChange: (next: Toolbox.TestCase) => void;
  onRemove: () => void;
  onRun: () => void;
  onConfirm: () => void;
  onCancelPreview: () => void;
}) {
  const t = useTranslations("Toolboxes.test.saved");
  const lastProp = useRef(testCase);
  const [argsText, setArgsText] = useState(() => argumentsText(testCase));
  const [assertsText, setAssertsText] = useState(() =>
    assertionsText(testCase),
  );
  const [argsError, setArgsError] = useState<string>();
  const [assertsError, setAssertsError] = useState<string>();
  const operationError = issueAt(issues ?? {}, `tests.${index}.operation`);
  const argumentIssue = issueAt(issues ?? {}, `tests.${index}.arguments`);
  const assertionIssue = issueAt(issues ?? {}, `tests.${index}.assertions`);
  const controlsDisabled = readOnly || running;
  const invalid = argsError !== undefined || assertsError !== undefined;

  useEffect(() => {
    if (lastProp.current === testCase) return;
    lastProp.current = testCase;
    setArgsText(argumentsText(testCase));
    setAssertsText(assertionsText(testCase));
    setArgsError(undefined);
    setAssertsError(undefined);
  }, [testCase]);

  function emit(next: Toolbox.TestCase) {
    lastProp.current = next;
    onChange(next);
  }

  function changeArguments(value: string) {
    setArgsText(value);
    const parsed = parseArgumentsJson(value);
    if ("error" in parsed) {
      setArgsError(t("invalidArguments"));
      return;
    }
    setArgsError(undefined);
    emit({ ...testCase, arguments: parsed.arguments });
  }

  function changeAssertions(value: string) {
    setAssertsText(value);
    const parsed = parseAssertionsJson(value);
    if ("error" in parsed) {
      setAssertsError(t("invalidAssertions"));
      return;
    }
    setAssertsError(undefined);
    emit({ ...testCase, assertions: parsed.assertions });
  }

  const operationOptions = operations.includes(testCase.operation)
    ? operations
    : [testCase.operation, ...operations];

  const confirmTarget = preview?.index === index ? preview : undefined;

  return (
    <Card
      withBorder
      padding="sm"
      radius="sm"
      id={fieldAnchorId(`tests.${index}`)}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="center" wrap="wrap">
          <Text size="sm" fw={600}>
            {t("caseTitle", { count: index + 1 })}
          </Text>
          <Group gap="xs" wrap="wrap">
            {result && (
              <Badge variant="light" color={result.passed ? "green" : "red"}>
                {result.passed ? t("passed") : t("failed")}
              </Badge>
            )}
            {!readOnly && (
              <Button
                type="button"
                variant="subtle"
                color="red"
                size="xs"
                aria-label={t("remove", { count: index + 1 })}
                disabled={controlsDisabled}
                onClick={onRemove}
              >
                {t("removeAction")}
              </Button>
            )}
          </Group>
        </Group>
        <Select
          id={fieldAnchorId(`tests.${index}.operation`)}
          label={t("operation")}
          data={operationOptions.map((name) => ({ value: name, label: name }))}
          value={testCase.operation}
          onChange={(value) => {
            if (value !== null) emit({ ...testCase, operation: value });
          }}
          error={operationError}
          disabled={controlsDisabled}
          allowDeselect={false}
          comboboxProps={{ withinPortal: true }}
        />
        <JsonField
          id={fieldAnchorId(`tests.${index}.arguments`)}
          label={t("arguments")}
          description={t("argumentsHint")}
          value={argsText}
          onChange={changeArguments}
          error={argsError ?? argumentIssue}
          minRows={3}
          disabled={controlsDisabled}
        />
        <JsonField
          id={fieldAnchorId(`tests.${index}.assertions`)}
          label={t("assertions")}
          description={t("assertionsHint")}
          value={assertsText}
          onChange={changeAssertions}
          error={assertsError ?? assertionIssue}
          minRows={4}
          disabled={controlsDisabled}
        />
        <Group gap="sm" align="center" wrap="wrap">
          <Button
            type="button"
            variant="default"
            size="xs"
            aria-label={t("runLabel", { count: index + 1 })}
            loading={running && preview === undefined}
            disabled={
              controlsDisabled || invalid || runDisabledReason !== undefined
            }
            title={runDisabledReason}
            onClick={onRun}
          >
            {t("run")}
          </Button>
          {runDisabledReason && (
            <Text size="xs" c="dimmed">
              {runDisabledReason}
            </Text>
          )}
        </Group>
        {confirmTarget && (
          <Alert color="yellow" role="status">
            <Stack gap="sm">
              <Text size="sm">{t("confirmationRequired")}</Text>
              <Group gap="sm">
                <Button
                  type="button"
                  size="xs"
                  loading={running}
                  disabled={running}
                  onClick={onConfirm}
                >
                  {t("confirm")}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="default"
                  disabled={running}
                  onClick={onCancelPreview}
                >
                  {t("cancel")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {result && (
          <Stack gap="xs">
            {result.failures.length > 0 && (
              <Alert color="red" role="alert">
                <List size="sm" spacing={2}>
                  {result.failures.map((failure, failureIndex) => (
                    <List.Item key={failureIndex}>{failure}</List.Item>
                  ))}
                </List>
              </Alert>
            )}
            {result.output !== undefined && (
              <Text
                component="pre"
                size="xs"
                ff="monospace"
                style={{
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  margin: 0,
                }}
              >
                {result.output}
              </Text>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-end" wrap="wrap">
      <Stack gap={2}>
        <Text size="sm" fw={600}>
          {title}
        </Text>
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      </Stack>
      {action}
    </Group>
  );
}

/** Saved test cases carried with the draft, their live run results and captured fixtures. */
export function SavedTestsSection({
  toolboxID,
  tests,
  operations,
  readOnly,
  issues,
  runDisabledReason,
  onChange,
}: {
  toolboxID?: string;
  tests: readonly Toolbox.TestCase[];
  operations: readonly string[];
  readOnly: boolean;
  issues?: Issues;
  runDisabledReason?: string;
  onChange: (tests: Toolbox.TestCase[]) => void;
}) {
  const t = useTranslations("Toolboxes.test.saved");
  const tFixtures = useTranslations("Toolboxes.test.fixtures");
  const locale = useLocale();
  const action = useAction();
  const [results, setResults] = useState<Record<number, CaseResult>>({});
  const [pending, setPending] = useState<PendingPreview>();
  const [fixtures, setFixtures] = useState<Fixture[]>([]);

  function updateCase(index: number, next: Toolbox.TestCase) {
    onChange(tests.map((entry, at) => (at === index ? next : entry)));
  }

  function removeCase(index: number) {
    onChange(tests.filter((_, at) => at !== index));
    setResults({});
    setPending(undefined);
  }

  function finishCase(
    index: number,
    testCase: Toolbox.TestCase,
    result: Toolbox.TestResult,
  ) {
    const evaluation = evaluateCaseResult(testCase, result);
    const passed = evaluation.passed;
    setResults((current) => ({
      ...current,
      [index]: {
        passed,
        failures: evaluation.failures,
        ...(result.output === undefined ? {} : { output: result.output }),
      },
    }));
    setFixtures((current) => [
      ...current,
      {
        operation: testCase.operation,
        arguments: testCase.arguments,
        request: result.request,
        ...(result.output === undefined ? {} : { output: result.output }),
        ...(result.error === undefined ? {} : { error: result.error }),
        passed,
        recordedAt: new Date().toISOString(),
      },
    ]);
  }

  async function runCase(index: number) {
    if (!toolboxID || action.pending) return;
    const testCase = tests[index];
    if (!testCase) return;
    setPending(undefined);
    const done = await action.runDetailed(() =>
      client.toolbox.test(toolboxID, {
        operation: testCase.operation,
        arguments: testCase.arguments,
      }),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setResults((current) => ({
        ...current,
        [index]: { passed: false, failures: [mapped.message] },
      }));
      return;
    }
    if (
      done.value.confirmationRequired &&
      done.value.confirmationToken !== undefined
    ) {
      setPending({
        index,
        operation: testCase.operation,
        arguments: testCase.arguments,
        token: done.value.confirmationToken,
      });
      return;
    }
    finishCase(index, testCase, done.value);
  }

  async function confirmCase() {
    if (!pending || !toolboxID || action.pending) return;
    const testCase = tests[pending.index];
    if (!testCase) return;
    const done = await action.runDetailed(() =>
      client.toolbox.test(toolboxID, {
        operation: pending.operation,
        arguments: pending.arguments,
        confirm: true,
        confirmationToken: pending.token,
      }),
    );
    setPending(undefined);
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setResults((current) => ({
        ...current,
        [pending.index]: { passed: false, failures: [mapped.message] },
      }));
      return;
    }
    finishCase(pending.index, testCase, done.value);
  }

  return (
    <Stack gap="md">
      <SectionHeader
        title={t("title")}
        description={t("description")}
        action={
          readOnly ? undefined : (
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={operations.length === 0}
              onClick={() => {
                const operation = operations[0];
                if (operation) onChange([...tests, emptyTestCase(operation)]);
              }}
            >
              {t("add")}
            </Button>
          )
        }
      />
      {tests.length === 0 ? (
        <Text size="sm" c="dimmed">
          {operations.length === 0 ? t("noOperations") : t("empty")}
        </Text>
      ) : (
        <Stack gap="sm">
          {tests.map((testCase, index) => (
            <SavedCaseCard
              key={index}
              index={index}
              testCase={testCase}
              operations={operations}
              readOnly={readOnly}
              issues={issues}
              runDisabledReason={runDisabledReason}
              running={action.pending}
              result={results[index]}
              preview={pending}
              onChange={(next) => updateCase(index, next)}
              onRemove={() => removeCase(index)}
              onRun={() => void runCase(index)}
              onConfirm={() => void confirmCase()}
              onCancelPreview={() => setPending(undefined)}
            />
          ))}
        </Stack>
      )}

      <SectionHeader
        title={tFixtures("title")}
        description={tFixtures("description")}
      />
      {fixtures.length === 0 ? (
        <Text size="sm" c="dimmed">
          {tFixtures("empty")}
        </Text>
      ) : (
        <Stack gap="sm">
          {[...fixtures].reverse().map((fixture, index) => (
            <Card
              key={`${fixture.recordedAt}:${index}`}
              withBorder
              padding="sm"
              radius="sm"
            >
              <Stack gap={4}>
                <Group gap="xs" wrap="wrap">
                  <Text size="sm" fw={500}>
                    {fixture.operation}
                  </Text>
                  <Badge
                    variant="light"
                    color={fixture.passed ? "green" : "red"}
                  >
                    {fixture.passed ? t("passed") : t("failed")}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {tFixtures("captured", {
                      value: formatDate(fixture.recordedAt, locale),
                    })}
                  </Text>
                </Group>
                <Text size="xs" ff="monospace">
                  {fixture.request.method} {fixture.request.url}
                </Text>
                <Text size="xs" c="dimmed" style={{ wordBreak: "break-word" }}>
                  {tFixtures("arguments")}: {JSON.stringify(fixture.arguments)}
                </Text>
                {fixture.output !== undefined && (
                  <Text
                    component="pre"
                    size="xs"
                    ff="monospace"
                    style={{
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      margin: 0,
                    }}
                  >
                    {fixture.output}
                  </Text>
                )}
                {fixture.error !== undefined && (
                  <Text size="sm" c="red">
                    {fixture.error}
                  </Text>
                )}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
