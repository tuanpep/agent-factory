"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  PasswordInput,
  Select,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import { Provider } from "@xone/contracts/provider";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type FormEvent } from "react";

import { EditorPage } from "@/app/_components/editor-page";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { JsonField } from "@/app/_components/json-field";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import {
  errorMessage,
  isNotFound,
  mapError,
  type MappedError,
} from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  createProviderInput,
  updateProviderInput,
} from "../_lib/provider-form";

function ProviderBreadcrumbs({ current }: { current: string }) {
  const t = useTranslations("Providers");
  return (
    <Breadcrumbs>
      <Anchor component={Link} href="/admin/providers" size="sm">
        {t("title")}
      </Anchor>
      <span>{current}</span>
    </Breadcrumbs>
  );
}

function ProviderForm({
  editing,
  onReload,
}: {
  editing?: Provider.Detail;
  onReload?: () => void;
}) {
  const t = useTranslations("Providers");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [revision, setRevision] = useState<number | undefined>(
    editing?.revision,
  );
  const [name, setName] = useState(editing?.name ?? "");
  const [kind, setKind] = useState<Provider.Kind>(
    editing?.kind ?? "openai-compatible",
  );
  const [api, setApi] = useState<Provider.Api>(
    editing?.api ?? "chat-completions",
  );
  const [models, setModels] = useState<string[]>(editing?.models ?? []);
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? "");
  const [pricing, setPricing] = useState(
    editing?.pricing ? JSON.stringify(editing.pricing, null, 2) : "",
  );
  const [capabilities, setCapabilities] = useState(
    editing?.capabilities ? JSON.stringify(editing.capabilities, null, 2) : "",
  );
  const [apiKey, setApiKey] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [saveState, setSaveState] = useState<SaveState>("clean");
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();
  const title = t(editing ? "editTitle" : "createTitle");

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  function fail(cause: unknown) {
    const mapped = mapError(cause);
    setIssues(mapped.issues);
    setError(mapped);
    setSaveState("error");
    if (formRef.current && Object.keys(mapped.issues).length > 0) {
      focusFirstInvalid(mapped.issues, formRef.current);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const form = {
      name,
      kind,
      // The default is left unsent unless a stored choice is being changed.
      ...(kind === "openai-compatible" && (api === "responses" || editing?.api)
        ? { api }
        : {}),
      models,
      baseUrl,
      apiKey,
      pricing,
      // Blank clears stored records, so it is sent only when there are some.
      ...(capabilities.trim() || editing?.capabilities ? { capabilities } : {}),
    };
    if (editing) {
      const found = updateProviderInput(form, revision ?? editing.revision);
      if ("issues" in found) {
        reject(found.issues);
        return;
      }
      setIssues({});
      setSaveState("saving");
      const result = await runDetailed(() =>
        client.provider.update(editing.id, found.input),
      );
      if ("failure" in result) {
        fail(result.failure);
        return;
      }
      setRevision(result.value.revision);
      setApiKey("");
      invalidate("provider.list");
      setSaveState("saved");
      return;
    }
    const found = createProviderInput(form);
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => client.provider.create(found.input));
    if ("failure" in result) {
      fail(result.failure);
      return;
    }
    setApiKey("");
    invalidate("provider.list");
    router.push("/admin/providers");
  }

  return (
    <EditorPage
      title={editing?.name ?? title}
      breadcrumbs={<ProviderBreadcrumbs current={editing?.name ?? title} />}
      width="form"
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="provider-form" title={title}>
            <FieldIssueSummary issues={issues} id="provider-issues" />
            {error && (
              <Alert color="red" title={t("failed")} role="alert">
                <Stack gap="sm">
                  <Text size="sm">{error.message}</Text>
                  {error.status === 409 && onReload && (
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
            <Select
              id={fieldAnchorId("kind")}
              label={t("fields.kind")}
              description={t("kindHint")}
              data={Provider.Kind.options.map((value) => ({
                value,
                label: t(`kinds.${value}`),
              }))}
              value={kind}
              onChange={(value) => {
                if (value) setKind(Provider.Kind.parse(value));
              }}
              allowDeselect={false}
              error={issues.kind}
              disabled={pending}
            />
            {kind === "openai-compatible" && (
              <Select
                id={fieldAnchorId("api")}
                label={t("fields.api")}
                description={t("apiHint")}
                data={Provider.Api.options.map((value) => ({
                  value,
                  label: t(`apis.${value}`),
                }))}
                value={api}
                onChange={(value) => {
                  if (value) setApi(Provider.Api.parse(value));
                }}
                allowDeselect={false}
                error={issues.api}
                disabled={pending}
              />
            )}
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
            <JsonField
              id={fieldAnchorId("pricing")}
              label={t("fields.pricing")}
              description={t("pricingHint")}
              placeholder={t("pricingPlaceholder")}
              value={pricing}
              onChange={setPricing}
              error={issueAt(issues, "pricing")}
              minRows={4}
              disabled={pending}
            />
            <JsonField
              id={fieldAnchorId("capabilities")}
              label={t("fields.capabilities")}
              description={t("capabilitiesHint")}
              placeholder={t("capabilitiesPlaceholder")}
              value={capabilities}
              onChange={setCapabilities}
              error={issueAt(issues, "capabilities")}
              minRows={4}
              disabled={pending}
            />
            <PasswordInput
              id={fieldAnchorId("apiKey")}
              label={t("fields.apiKey")}
              description={
                editing ? t("apiKeyHintEdit") : t("apiKeyHintCreate")
              }
              placeholder={editing ? t("apiKeyPlaceholderEdit") : undefined}
              autoComplete="new-password"
              value={apiKey}
              onChange={(event) => setApiKey(event.currentTarget.value)}
              error={issues.apiKey}
              disabled={pending}
              required={!editing}
            />
          </FormSection>
          <StickyActionBar>
            <SaveStatus state={saveState} error={error?.message} />
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("save")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/admin/providers")}
                disabled={pending}
              >
                {tCommon("cancel")}
              </Button>
            </Group>
          </StickyActionBar>
        </Stack>
      </form>
    </EditorPage>
  );
}

export function ProviderCreatePage() {
  return <ProviderForm />;
}

export function ProviderEditPage({ id }: { id: string }) {
  const t = useTranslations("Providers");
  const load = useCallback(() => client.provider.get(id), [id]);
  const resource = useResource(`provider:${id}`, load);

  if (resource.data !== undefined) {
    return (
      <ProviderForm
        key={`${resource.data.id}:${resource.data.updatedAt}`}
        editing={resource.data}
        onReload={resource.reload}
      />
    );
  }
  if (resource.error !== undefined && isNotFound(resource.error)) {
    return (
      <PageContainer variant="form">
        <EmptyState
          tone="notFound"
          title={t("notFound.title")}
          action={{ label: t("notFound.back"), href: "/admin/providers" }}
        />
      </PageContainer>
    );
  }
  return (
    <PageContainer variant="form">
      <LoadState
        error={
          resource.error === undefined
            ? undefined
            : errorMessage(resource.error)
        }
        onRetry={resource.reload}
      />
    </PageContainer>
  );
}
