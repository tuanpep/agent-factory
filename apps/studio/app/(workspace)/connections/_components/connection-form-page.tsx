"use client";

import {
  Alert,
  Anchor,
  Autocomplete,
  Breadcrumbs,
  Button,
  Group,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import type { Connection } from "@xone/contracts/connection";
import type { Secret } from "@xone/contracts/secret";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { EditorPage } from "@/app/_components/editor-page";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import {
  errorMessage,
  isNotFound,
  mapError,
  type MappedError,
} from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { connectionApi } from "../_lib/connection-api";
import {
  emptyCreateForm,
  validateConnectionCreate,
  validateConnectionUpdate,
  type ConnectionCreateForm,
  type ConnectionUpdateForm,
} from "../_lib/connection-form";

const loadToolboxes = () => client.toolbox.list();
const loadSecrets = () => client.secret.list();

function ConnectionBreadcrumbs({ current }: { current: string }) {
  const t = useTranslations("Connections");
  return (
    <Breadcrumbs>
      <Anchor component={Link} href="/connections" size="sm">
        {t("title")}
      </Anchor>
      <span>{current}</span>
    </Breadcrumbs>
  );
}

function schemeLabel(scheme: Toolbox.AuthScheme) {
  return scheme.type === "oauth2"
    ? `${scheme.id} (${scheme.type} · ${scheme.flow})`
    : `${scheme.id} (${scheme.type})`;
}

/** Create a personal connection, or a shared one when an administrator chooses that scope. */
export function ConnectionCreatePage() {
  const t = useTranslations("Connections");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const toolboxes = useResource<Toolbox.Summary[]>(
    "toolbox.list",
    loadToolboxes,
  );
  const secrets = useResource<Secret.Metadata[]>("secret.list", loadSecrets);
  const [form, setForm] = useState<ConnectionCreateForm>(emptyCreateForm);
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  const loadToolboxDetail = useCallback(
    () =>
      form.toolboxID
        ? client.toolbox.get(form.toolboxID)
        : Promise.resolve(undefined),
    [form.toolboxID],
  );
  const detail = useResource<Toolbox.Detail | undefined>(
    `toolbox.detail:${form.toolboxID || "none"}`,
    loadToolboxDetail,
  );
  const schemes = detail.data?.spec.auth ?? [];
  const effectiveAuthSchemeID = form.authSchemeID || schemes[0]?.id || "";
  const selectedScheme = schemes.find(
    (scheme) => scheme.id === effectiveAuthSchemeID,
  );
  const secretNames = useMemo(
    () => (secrets.data ?? []).map((secret) => secret.name).sort(),
    [secrets.data],
  );

  function update(patch: Partial<ConnectionCreateForm>) {
    setForm((last) => ({ ...last, ...patch }));
  }

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validateConnectionCreate(
      { ...form, authSchemeID: effectiveAuthSchemeID },
      { scheme: selectedScheme, isAdmin: admin },
    );
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => connectionApi.create(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    invalidate("connection.list");
    router.push("/connections");
  }

  const toolboxOptions = (toolboxes.data ?? []).map((toolbox) => ({
    value: toolbox.id,
    label: toolbox.name,
  }));
  const schemeOptions = schemes.map((scheme) => ({
    value: scheme.id,
    label: schemeLabel(scheme),
  }));
  const loadingToolboxes =
    toolboxes.data === undefined && toolboxes.error === undefined;
  const toolboxError =
    toolboxes.error === undefined ? undefined : errorMessage(toolboxes.error);

  return (
    <EditorPage
      width="form"
      title={t("create.title")}
      breadcrumbs={<ConnectionBreadcrumbs current={t("create.title")} />}
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="connection-form" title={t("form.sectionTitle")}>
            <FieldIssueSummary issues={issues} id="connection-issues" />
            {error && (
              <Alert color="red" title={t("form.failed")} role="alert">
                {error.message}
              </Alert>
            )}
            <Select
              id={fieldAnchorId("toolboxID")}
              label={t("fields.toolbox")}
              placeholder={t("fields.toolboxPlaceholder")}
              data={toolboxOptions}
              value={form.toolboxID || null}
              onChange={(toolboxID) => {
                setForm((last) => ({
                  ...emptyCreateForm(),
                  scope: last.scope,
                  toolboxID: toolboxID ?? "",
                }));
              }}
              searchable
              disabled={pending || loadingToolboxes}
              required
              error={issues.toolboxID ?? toolboxError}
              description={
                loadingToolboxes ? t("fields.loadingToolboxes") : undefined
              }
            />
            {form.toolboxID && detail.error ? (
              <Alert color="red" role="alert">
                {errorMessage(detail.error)}
              </Alert>
            ) : null}
            {form.toolboxID && detail.data && schemes.length === 0 && (
              <Text size="sm" c="dimmed">
                {t("fields.noSchemes")}
              </Text>
            )}
            <Select
              id={fieldAnchorId("authSchemeID")}
              label={t("fields.authScheme")}
              placeholder={t("fields.authSchemePlaceholder")}
              data={schemeOptions}
              value={effectiveAuthSchemeID || null}
              onChange={(authSchemeID) =>
                update({ authSchemeID: authSchemeID ?? "" })
              }
              disabled={pending || schemeOptions.length === 0}
              required
              error={issues.authSchemeID}
            />
            <Select
              id={fieldAnchorId("scope")}
              label={t("fields.scope")}
              description={t("fields.scopeHint")}
              data={
                admin
                  ? [
                      { value: "personal", label: t("scopes.personal") },
                      { value: "shared", label: t("scopes.shared") },
                    ]
                  : [{ value: "personal", label: t("scopes.personal") }]
              }
              value={form.scope}
              onChange={(scope) => {
                if (scope === "personal" || scope === "shared")
                  update({ scope });
              }}
              allowDeselect={false}
              disabled={pending || !admin}
              error={issues.scope}
            />
            {selectedScheme && selectedScheme.type !== "oauth2" && (
              <Stack gap="xs">
                <Autocomplete
                  id={fieldAnchorId("secret")}
                  label={t("fields.secret")}
                  description={t("fields.secretHint")}
                  placeholder={t("fields.secretPlaceholder")}
                  data={secretNames}
                  value={form.secret}
                  onChange={(secret) => update({ secret })}
                  disabled={pending}
                  required
                  error={issues.secret}
                />
                <Anchor
                  component={Link}
                  href="/secrets/new"
                  size="xs"
                  w="fit-content"
                >
                  {t("fields.addSecret")}
                </Anchor>
              </Stack>
            )}
            {selectedScheme?.type === "oauth2" && form.scope === "shared" && (
              <Stack gap="sm">
                <TextInput
                  id={fieldAnchorId("clientID")}
                  label={t("fields.clientID")}
                  description={t("fields.clientIDHint")}
                  value={form.clientID}
                  onChange={(event) =>
                    update({ clientID: event.currentTarget.value })
                  }
                  disabled={pending}
                  required
                  autoComplete="off"
                  error={issues.clientID}
                />
                <PasswordInput
                  id={fieldAnchorId("clientSecret")}
                  label={t("fields.clientSecret")}
                  description={t("fields.clientSecretHint")}
                  value={form.clientSecret}
                  onChange={(event) =>
                    update({ clientSecret: event.currentTarget.value })
                  }
                  disabled={pending}
                  required
                  autoComplete="new-password"
                  error={issues.clientSecret}
                />
                <Text size="sm" c="dimmed">
                  {t("fields.sharedOAuthHint")}
                </Text>
              </Stack>
            )}
            {selectedScheme?.type === "oauth2" && form.scope === "personal" && (
              <Alert color="blue">
                <Text size="sm">
                  {selectedScheme.flow === "clientCredentials"
                    ? t("fields.clientCredentialsPersonal")
                    : t("fields.personalOAuthHint")}
                </Text>
              </Alert>
            )}
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("form.save")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/connections")}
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

function ConnectionEditForm({
  connection,
}: {
  connection: Connection.Metadata;
}) {
  const t = useTranslations("Connections");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const secrets = useResource<Secret.Metadata[]>("secret.list", loadSecrets);
  const [form, setForm] = useState<ConnectionUpdateForm>({
    secret: "",
    clientID: "",
    clientSecret: "",
    disabled: connection.disabled,
  });
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [notice, setNotice] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();
  const secretNames = useMemo(
    () => (secrets.data ?? []).map((secret) => secret.name).sort(),
    [secrets.data],
  );
  const oauth = connection.fingerprint.type === "oauth2";
  const sharedOAuth = oauth && connection.scope === "shared";

  function update(patch: Partial<ConnectionUpdateForm>) {
    setForm((last) => ({ ...last, ...patch }));
  }

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setNotice(undefined);
    const found = validateConnectionUpdate(form, connection);
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(() =>
      connectionApi.update(connection.id, found.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setForm((last) => ({
      ...last,
      secret: "",
      clientID: "",
      clientSecret: "",
      disabled: result.value.disabled,
    }));
    setNotice(t("edit.saved"));
    invalidate("connection");
  }

  return (
    <EditorPage
      width="form"
      title={t("edit.title")}
      breadcrumbs={<ConnectionBreadcrumbs current={t("edit.title")} />}
      meta={
        <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {connection.toolboxID} · {connection.authSchemeID}
        </Text>
      }
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="connection-form" title={t("form.sectionTitle")}>
            <FieldIssueSummary issues={issues} id="connection-issues" />
            {notice && (
              <Alert color="green" role="status">
                {notice}
              </Alert>
            )}
            {error && (
              <Alert color="red" title={t("form.failed")} role="alert">
                {error.message}
              </Alert>
            )}
            {!oauth && (
              <Stack gap="xs">
                <Autocomplete
                  id={fieldAnchorId("secret")}
                  label={t("fields.secret")}
                  description={t("edit.secretHint")}
                  placeholder={t("fields.secretPlaceholder")}
                  data={secretNames}
                  value={form.secret}
                  onChange={(secret) => update({ secret })}
                  disabled={pending}
                  error={issues.secret}
                />
                <Anchor
                  component={Link}
                  href="/secrets/new"
                  size="xs"
                  w="fit-content"
                >
                  {t("fields.addSecret")}
                </Anchor>
              </Stack>
            )}
            {sharedOAuth && (
              <Stack gap="sm">
                <TextInput
                  id={fieldAnchorId("clientID")}
                  label={t("fields.clientID")}
                  description={t("edit.clientIDHint")}
                  value={form.clientID}
                  onChange={(event) =>
                    update({ clientID: event.currentTarget.value })
                  }
                  disabled={pending}
                  autoComplete="off"
                  error={issues.clientID}
                />
                <PasswordInput
                  id={fieldAnchorId("clientSecret")}
                  label={t("fields.clientSecret")}
                  description={t("edit.clientSecretHint")}
                  value={form.clientSecret}
                  onChange={(event) =>
                    update({ clientSecret: event.currentTarget.value })
                  }
                  disabled={pending}
                  autoComplete="new-password"
                  error={issues.clientSecret}
                />
              </Stack>
            )}
            {oauth && connection.scope === "personal" && (
              <Text size="sm" c="dimmed">
                {t("edit.personalOAuthHint")}
              </Text>
            )}
            <Switch
              id={fieldAnchorId("disabled")}
              label={t("fields.disabled")}
              description={t("edit.disabledHint")}
              checked={form.disabled}
              onChange={(event) =>
                update({ disabled: event.currentTarget.checked })
              }
              disabled={pending || (connection.disabled && !admin)}
              error={issues.disabled}
            />
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("form.save")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/connections")}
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

/** Edit an existing connection's write-only values or disabled state. */
export function ConnectionEditPage({ id }: { id: string }) {
  const t = useTranslations("Connections");
  const loadConnection = useCallback(() => connectionApi.get(id), [id]);
  const resource = useResource<Connection.Metadata>(
    `connection.detail:${id}`,
    loadConnection,
  );
  if (!resource.data) {
    if (resource.error && isNotFound(resource.error)) {
      return (
        <PageContainer variant="form">
          <EmptyState
            tone="notFound"
            title={t("edit.notFoundTitle")}
            description={t("edit.notFoundDescription")}
            action={{ label: t("backToList"), href: "/connections" }}
          />
        </PageContainer>
      );
    }
    return (
      <LoadState
        error={resource.error ? errorMessage(resource.error) : undefined}
        onRetry={resource.reload}
      />
    );
  }
  return (
    <ConnectionEditForm key={resource.data.id} connection={resource.data} />
  );
}
