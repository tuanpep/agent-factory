"use client";

import {
  Alert,
  Button,
  Group,
  PasswordInput,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { mapError, type MappedError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import {
  createProviderInput,
  updateProviderInput,
} from "../_lib/provider-form";
import { createProvider, updateProvider } from "../_lib/queries";

export function ProviderForm({
  editing,
  onStart,
  onSaved,
  onCancelEdit,
  onReload,
}: {
  editing?: Provider.Info;
  onStart: () => void;
  onSaved: (provider: Provider.Info, created: boolean) => void;
  onCancelEdit: () => void;
  onReload: () => void;
}) {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const [name, setName] = useState(editing?.name ?? "");
  const [models, setModels] = useState<string[]>(editing?.models ?? []);
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function clearForm() {
    setName("");
    setModels([]);
    setBaseUrl("");
    setApiKey("");
  }

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  function fail(cause: unknown) {
    const mapped = mapError(cause);
    setIssues(mapped.issues);
    setError(mapped);
    if (formRef.current && Object.keys(mapped.issues).length > 0) {
      focusFirstInvalid(mapped.issues, formRef.current);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    setError(undefined);
    const form = { name, models, baseUrl, apiKey };
    if (editing) {
      const found = updateProviderInput(form);
      if ("issues" in found) {
        reject(found.issues);
        return;
      }
      setIssues({});
      const result = await runDetailed(() =>
        updateProvider(editing.id, found.input),
      );
      if ("failure" in result) {
        fail(result.failure);
        return;
      }
      setApiKey("");
      onSaved(result.value, false);
      return;
    }
    const found = createProviderInput(form);
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => createProvider(found.input));
    if ("failure" in result) {
      fail(result.failure);
      return;
    }
    clearForm();
    onSaved(result.value, true);
  }

  function cancel() {
    clearForm();
    setIssues({});
    setError(undefined);
    onCancelEdit();
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <FormSection
        id="provider-form"
        title={t(editing ? "editTitle" : "createTitle")}
      >
        <FieldIssueSummary issues={issues} id="provider-issues" />
        {error && (
          <Alert color="red" title={t("failed")} role="alert">
            <Stack gap="sm">
              <Text size="sm">{error.message}</Text>
              {error.status === 409 && (
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  w="fit-content"
                  onClick={onReload}
                >
                  {t("reload")}
                </Button>
              )}
            </Stack>
          </Alert>
        )}
        <TextInput
          id={fieldAnchorId("name")}
          label={t("fields.name")}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          error={issues.name}
          disabled={pending}
          required
        />
        <TagsInput
          id={fieldAnchorId("models")}
          label={t("fields.models")}
          description={t("modelsHint")}
          placeholder={t("modelsPlaceholder")}
          value={models}
          onChange={setModels}
          error={issueAt(issues, "models")}
          maxTags={100}
          disabled={pending}
          required
        />
        <TextInput
          id={fieldAnchorId("baseUrl")}
          label={t("fields.baseUrl")}
          description={t("baseUrlHint")}
          placeholder={t("baseUrlPlaceholder")}
          autoComplete="off"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.currentTarget.value)}
          error={issues.baseUrl}
          disabled={pending}
        />
        <PasswordInput
          id={fieldAnchorId("apiKey")}
          label={t("fields.apiKey")}
          description={editing ? t("apiKeyHintEdit") : t("apiKeyHintCreate")}
          placeholder={editing ? t("apiKeyPlaceholderEdit") : undefined}
          autoComplete="new-password"
          value={apiKey}
          onChange={(event) => setApiKey(event.currentTarget.value)}
          error={issues.apiKey}
          disabled={pending}
          required={!editing}
        />
        <Group gap="sm">
          <Button type="submit" loading={pending}>
            {t("save")}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={cancel}
            disabled={pending}
          >
            {tCommon("cancel")}
          </Button>
        </Group>
      </FormSection>
    </form>
  );
}
