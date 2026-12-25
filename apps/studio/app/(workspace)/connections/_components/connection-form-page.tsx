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
import { useRouter, useSearchParams } from "next/navigation";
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
  newConnectionSecretName,
  tokenFormat,
  validateConnectionCreate,
  validateConnectionUpdate,
  validateTokenSecret,
  type ConnectionCreateForm,
  type ConnectionUpdateForm,
} from "../_lib/connection-form";

const loadToolboxes = () => client.toolbox.list();
const loadSecrets = () => client.secret.list();

type TokenDraft =
  | { kind: "paste"; value: string; name?: string }
  | { kind: "existing" }
  | { kind: "saved"; name: string };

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

function TokenFields({
  format,
  token,
  pending,
  issue,
  failed,
  onSourceChange,
  onPaste,
}: {
  format: NonNullable<ReturnType<typeof tokenFormat>>;
  token: TokenDraft;
  pending: boolean;
  issue?: string;
  failed: boolean;
  onSourceChange: (source: "paste" | "existing") => void;
  onPaste: (value: string) => void;
}) {
  const t = useTranslations("Connections");
  return (
    <Stack gap="xs">
      <Select
        label={t("fields.credentialSource")}
        data={[
          { value: "paste", label: t("fields.pasteToken") },
          { value: "existing", label: t("fields.useExistingSecret") },
        ]}
        value={token.kind === "saved" ? "paste" : token.kind}
        onChange={(source) => {
          if (source === "paste" || source === "existing")
            onSourceChange(source);
        }}
        allowDeselect={false}
        disabled={pending}
      />
      {token.kind === "paste" && (
        <TextInput
          id={fieldAnchorId("token")}
          type="password"
          label={t("fields.token")}
          description={t(
            format === "raw"
              ? "fields.rawTokenHint"
              : "fields.authorizationHint",
          )}
          value={token.value}
          onChange={(event) => onPaste(event.currentTarget.value)}
          disabled={pending}
          required
          autoComplete="new-password"
          error={issue}
        />
      )}
      {token.kind === "paste" && token.name && (
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {t("create.secretName")} <strong>{token.name}</strong>
        </Text>
      )}
      {token.kind === "saved" && failed && (
        <Alert color="blue" role="status">
          <Text size="sm">{t("create.tokenSaved")}</Text>
          <Anchor
            component={Link}
            href={{ pathname: "/secrets/new", query: { name: token.name } }}
            size="sm"
            style={{ overflowWrap: "anywhere" }}
          >
            {token.name}
          </Anchor>
          <Text size="sm">
            <Anchor component={Link} href="/secrets">
              {t("edit.openSecrets")}
            </Anchor>
          </Text>
        </Alert>
      )}
    </Stack>
  );
}

/** Create a personal connection, or a shared one when an administrator chooses that scope. */
export function ConnectionCreatePage() {
  const t = useTranslations("Connections");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedToolbox = searchParams.get("toolbox") ?? "";
  const { user } = useAuth();
  const admin = isAdmin(user);
  const toolboxes = useResource<Toolbox.Summary[]>(
    "toolbox.list",
    loadToolboxes,
  );
  const secrets = useResource<Secret.Metadata[]>("secret.list", loadSecrets);
  const [form, setForm] = useState<ConnectionCreateForm>(() => ({
    ...emptyCreateForm(),
    toolboxID: requestedToolbox,
  }));
  const [token, setToken] = useState<TokenDraft>({ kind: "paste", value: "" });
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [duplicateID, setDuplicateID] = useState<string>();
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
  const format = tokenFormat(selectedScheme);
  const secretNames = useMemo(
    () => (secrets.data ?? []).map((secret) => secret.name).sort(),
    [secrets.data],
  );

  function update(patch: Partial<ConnectionCreateForm>) {
    setForm((last) => ({ ...last, ...patch }));
  }

  function resetCredential(source: "paste" | "existing" = "paste") {
    setToken(
      source === "paste" ? { kind: "paste", value: "" } : { kind: "existing" },
    );
    setIssues({});
    setError(undefined);
    setDuplicateID(undefined);
  }

  function reject(next: Issues) {
    setIssues(next);
    if (formRef.current) focusFirstInvalid(next, formRef.current);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    setDuplicateID(undefined);
    const draft = format && token.kind === "paste" ? token : undefined;
    const secret = draft ? validateTokenSecret(draft.value) : undefined;
    if (secret && "issues" in secret) {
      reject(secret.issues);
      return;
    }
    const name = draft?.name;
    const found = validateConnectionCreate(
      {
        ...form,
        authSchemeID: effectiveAuthSchemeID,
        secret:
          name ?? (format && token.kind === "saved" ? token.name : form.secret),
      },
      { scheme: selectedScheme, isAdmin: admin },
    );
    if ("issues" in found) {
      reject(found.issues);
      return;
    }
    setIssues({});
    const result = await runDetailed(async () => {
      if (format && token.kind !== "existing") {
        const connections = await connectionApi.list();
        const existing = connections.find(
          (connection) =>
            connection.toolboxID === found.input.toolboxID &&
            connection.authSchemeID === found.input.authSchemeID &&
            connection.scope === found.input.scope &&
            (connection.scope === "personal"
              ? connection.ownerID === user?.id
              : admin && connection.ownerID === null),
        );
        if (existing) return { duplicateID: existing.id };
      }
      if (draft && secret && name) {
        await client.secret.put(name, secret.input).catch(() => {
          // Do not surface a response or error that could contain the pasted value.
          setToken({ ...draft, name: newConnectionSecretName() });
          throw new Error(t("create.tokenSaveFailed"));
        });
        setToken({ kind: "saved", name });
        invalidate("secret.list");
      }
      return connectionApi.create(found.input);
    });
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    if ("duplicateID" in result.value) {
      if (token.kind === "paste") setToken({ kind: "paste", value: "" });
      setDuplicateID(result.value.duplicateID);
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
            {duplicateID && (
              <Alert color="blue" role="status">
                <Text size="sm">{t("create.duplicate")}</Text>
                <Anchor
                  component={Link}
                  href={`/connections/${duplicateID}`}
                  size="sm"
                >
                  {t("create.editExisting")}
                </Anchor>
              </Alert>
            )}
            <Select
              id={fieldAnchorId("toolboxID")}
              label={t("fields.toolbox")}
              placeholder={t("fields.toolboxPlaceholder")}
              data={toolboxOptions}
              value={form.toolboxID || null}
              onChange={(toolboxID) => {
                resetCredential();
                setForm({
                  ...emptyCreateForm(),
                  scope: form.scope,
                  toolboxID: toolboxID ?? "",
                });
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
              onChange={(authSchemeID) => {
                resetCredential();
                setForm({
                  ...emptyCreateForm(),
                  toolboxID: form.toolboxID,
                  scope: form.scope,
                  authSchemeID: authSchemeID ?? "",
                });
              }}
              allowDeselect={false}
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
                if (scope !== "personal" && scope !== "shared") return;
                resetCredential(
                  token.kind === "existing" ? "existing" : "paste",
                );
                update({ scope, clientID: "", clientSecret: "" });
              }}
              allowDeselect={false}
              disabled={pending || !admin}
              error={issues.scope}
            />
            {format && (
              <TokenFields
                format={format}
                token={token}
                pending={pending}
                issue={issues.token}
                failed={Boolean(error || duplicateID)}
                onSourceChange={(source) => {
                  resetCredential(source);
                  update({ secret: "" });
                }}
                onPaste={(value) =>
                  setToken({
                    kind: "paste",
                    value,
                    name:
                      token.kind === "paste"
                        ? (token.name ?? newConnectionSecretName())
                        : undefined,
                  })
                }
              />
            )}
            {selectedScheme &&
              selectedScheme.type !== "oauth2" &&
              (!format || token.kind === "existing") && (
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
                <Anchor
                  component={Link}
                  href="/secrets"
                  size="xs"
                  w="fit-content"
                >
                  {t("edit.openSecrets")}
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
