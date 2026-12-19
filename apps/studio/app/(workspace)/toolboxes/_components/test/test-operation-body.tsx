"use client";

import { Alert, Button, Group, List, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { mapError } from "@/app/_lib/errors";
import { issueRows, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { testToolbox } from "../../_lib/queries";
import {
  argumentsFromForm,
  flatParameters,
  initialTestInputs,
  parseJsonText,
  parseTestArguments,
  testFingerprint,
  type ApiOperationEntry,
  type ToolboxDraft,
} from "../../_lib/toolbox-form";
import { TestArguments } from "./test-arguments";
import { TestPreviewCard, type PendingPreview } from "./test-preview-card";
import { TestResultCard } from "./test-result-card";

type TestFailure = { message: string; issues: Issues };

export function TestOperationBody({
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
        const [first] = Object.keys(converted.issues);
        if (first) {
          document
            .getElementById(fieldAnchorId(`test.arguments.${first}`))
            ?.focus();
        }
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
        document.getElementById(fieldAnchorId("test.arguments"))?.focus();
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
      testToolbox(toolboxID, {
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
      testToolbox(toolboxID, {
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
      <TestArguments
        structured={structured}
        params={params}
        inputs={inputs}
        argIssues={argIssues}
        argumentError={argumentError}
        argumentsText={argumentsText}
        controlsDisabled={controlsDisabled}
        pending={action.pending}
        onInput={updateInput}
        onArgumentsChange={handleArgumentsText}
      />

      {failure && (
        <Alert color="red" title={t("test.errorTitle")} role="alert">
          <Stack gap={4}>
            <Text size="sm">{failure.message}</Text>
            {Object.keys(failure.issues).length > 0 && (
              <List size="sm">
                {issueRows(failure.issues).map((row) => (
                  <List.Item key={row.path}>
                    {row.label}: {row.message}
                  </List.Item>
                ))}
              </List>
            )}
          </Stack>
        </Alert>
      )}

      <TestPreviewCard
        preview={preview}
        current={previewCurrent}
        stale={previewStale}
        risk={selectedEntry.operation.risk}
        pending={action.pending}
        onConfirm={() => void confirmTest()}
        onCancel={cancelPreview}
      />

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

      {result && <TestResultCard result={result} />}
    </Stack>
  );
}
