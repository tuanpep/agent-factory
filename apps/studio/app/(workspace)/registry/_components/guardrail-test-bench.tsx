"use client";

import {
  Alert,
  Button,
  Code,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import { Guardrail } from "@xone/contracts/guardrail";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import { useAction } from "@/app/_lib/use-request";

/** Sample-content evaluation of a saved guardrail, using the same engine checks a run applies. */
export function GuardrailTestBench({ itemID }: { itemID: string }) {
  const t = useTranslations("Registry");
  const [content, setContent] = useState("");
  const [stage, setStage] = useState<Guardrail.Stage>("output");
  const [result, setResult] = useState<Guardrail.TestResult>();
  const [error, setError] = useState<string>();
  const { pending, runDetailed } = useAction();

  async function run() {
    setError(undefined);
    const outcome = await runDetailed(() =>
      client.registry.testGuardrail(itemID, { content, stage }),
    );
    if ("failure" in outcome) {
      setError(mapError(outcome.failure).message);
      setResult(undefined);
      return;
    }
    setResult(outcome.value);
  }

  return (
    <FormSection
      id="guardrail-test"
      title={t("guardrail.test.title")}
      description={t("guardrail.test.description")}
    >
      <Textarea
        label={t("guardrail.test.content")}
        placeholder={t("guardrail.test.placeholder")}
        value={content}
        onChange={(event) => setContent(event.currentTarget.value)}
        minRows={5}
        disabled={pending}
      />
      <Select
        label={t("guardrail.test.stage")}
        data={Guardrail.STAGES.map((value) => ({ value, label: value }))}
        value={stage}
        onChange={(value) => {
          if (value) setStage(value as Guardrail.Stage);
        }}
        allowDeselect={false}
        disabled={pending}
      />
      <Button
        type="button"
        onClick={() => void run()}
        loading={pending}
        w="fit-content"
      >
        {t("guardrail.test.run")}
      </Button>
      {error && (
        <Alert color="red" title={t("guardrail.test.failed")} role="alert">
          {error}
        </Alert>
      )}
      {result && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t("guardrail.test.result", { action: result.action })}
          </Text>
          <Code block>{result.content}</Code>
          {result.findings.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("guardrail.test.noFindings")}
            </Text>
          ) : (
            <Stack gap={4}>
              {result.findings.map((finding, index) => (
                <Text key={index} size="sm">
                  {finding.action}: {finding.reason}
                </Text>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </FormSection>
  );
}
