"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Group,
  List,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { Toolbox } from "@xone/contracts/toolbox";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { DeleteButton } from "../components/delete-button";
import { client } from "../lib/client";
import type { Issues } from "../lib/issues";
import { useAction } from "../lib/use-request";
import {
  emptyDraft,
  emptyOperation,
  permissionDefault,
  testFingerprint,
  toDraft,
  toInput,
  type CredentialDraft,
  type OperationDraft,
  type ToolboxDraft,
} from "./toolbox-form";

export function ToolboxEditor({
  detail,
  versions,
  onSaved,
}: {
  /** Undefined while creating. */
  detail?: Toolbox.Detail;
  versions: Toolbox.VersionSummary[];
  onSaved: () => void;
}) {
  const t = useTranslations("Toolboxes");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [draft, setDraft] = useState<ToolboxDraft>(() =>
    detail ? toDraft(detail.spec) : emptyDraft(),
  );
  const [issues, setIssues] = useState<Issues>({});
  const [saved, setSaved] = useState(false);
  const [validation, setValidation] = useState<Toolbox.Validation>();
  const [testOperation, setTestOperation] = useState(
    draft.operations[0]?.name ?? "",
  );
  const [testArguments, setTestArguments] = useState("{}");
  const [testResult, setTestResult] = useState<Toolbox.TestResult>();
  const [confirmation, setConfirmation] = useState<{
    result: Toolbox.TestResult;
    operation: string;
    arguments: Record<string, unknown>;
    key: string;
  }>();
  const [argumentsIssue, setArgumentsIssue] = useState<string>();
  const { pending, error, run } = useAction();
  const id = detail?.id;

  const set = (patch: Partial<ToolboxDraft>) => {
    setSaved(false);
    setConfirmation(undefined);
    setTestResult(undefined);
    setDraft((last) => ({ ...last, ...patch }));
  };
  const setOperation = (index: number, patch: Partial<OperationDraft>) =>
    set({
      operations: draft.operations.map((operation, at) =>
        at === index ? { ...operation, ...patch } : operation,
      ),
    });
  const setCredential = (index: number, patch: Partial<CredentialDraft>) =>
    set({
      credentials: draft.credentials.map((credential, at) =>
        at === index ? { ...credential, ...patch } : credential,
      ),
    });

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setConfirmation(undefined);
    setTestResult(undefined);
    const found = toInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await run(() =>
      id
        ? client.toolbox.update(id, found.input)
        : client.toolbox.create(found.input),
    );
    if (!done) return;
    if (id) {
      setSaved(true);
      onSaved();
      return;
    }
    setDraft(emptyDraft());
    router.push(`/toolboxes/${done.value.id}`);
  }

  async function saveThen<T>(
    action: (toolboxID: string) => Promise<T>,
  ): Promise<T | undefined> {
    if (!id) return undefined;
    setConfirmation(undefined);
    setTestResult(undefined);
    const found = toInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return undefined;
    const done = await run(async () => {
      await client.toolbox.update(id, found.input);
      return action(id);
    });
    return done?.value;
  }

  async function validate() {
    setConfirmation(undefined);
    const result = await saveThen((toolboxID) =>
      client.toolbox.validate(toolboxID),
    );
    if (result) setValidation(result);
  }

  function parseTestArguments() {
    try {
      const parsed: unknown = JSON.parse(testArguments.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("Enter a JSON object.");
      setArgumentsIssue(undefined);
      return parsed as Record<string, unknown>;
    } catch (cause) {
      setArgumentsIssue(
        cause instanceof Error ? cause.message : "Enter a JSON object.",
      );
      return undefined;
    }
  }

  async function previewTest() {
    const args = parseTestArguments();
    if (!args) return;
    setConfirmation(undefined);
    setTestResult(undefined);
    const operation = testOperation;
    const key = testFingerprint(draft, operation, testArguments);
    const result = await saveThen((toolboxID) =>
      client.toolbox.test(toolboxID, {
        operation,
        arguments: args,
        confirm: false,
      }),
    );
    if (!result) return;
    if (result.confirmationRequired && result.confirmationToken) {
      setConfirmation({ result, operation, arguments: args, key });
      return;
    }
    setTestResult(result);
    onSaved();
  }

  async function confirmTest() {
    if (!id || !confirmation) return;
    const current = testFingerprint(draft, testOperation, testArguments);
    if (current !== confirmation.key) {
      setConfirmation(undefined);
      return;
    }
    const done = await run(() =>
      client.toolbox.test(id, {
        operation: confirmation.operation,
        arguments: confirmation.arguments,
        confirm: true,
        confirmationToken: confirmation.result.confirmationToken,
      }),
    );
    setConfirmation(undefined);
    if (!done) return;
    setTestResult(done.value);
    onSaved();
  }

  async function publish() {
    setConfirmation(undefined);
    const result = await saveThen((toolboxID) =>
      client.toolbox.publish(toolboxID, {}),
    );
    if (!result) return;
    setSaved(true);
    onSaved();
  }

  async function rollback(version: number) {
    if (!id) return;
    setConfirmation(undefined);
    const done = await run(() => client.toolbox.rollback(id, { version }));
    if (done) onSaved();
  }

  async function remove(toolboxID: string) {
    if (await run(() => client.toolbox.remove(toolboxID)))
      router.push("/toolboxes");
  }

  const testIssue =
    issues[
      `sources.0.operations.${draft.operations.findIndex((item) => item.name === testOperation)}.parameters`
    ];
  const activeConfirmation =
    confirmation &&
    confirmation.key === testFingerprint(draft, testOperation, testArguments)
      ? confirmation
      : undefined;

  return (
    <form onSubmit={save} noValidate>
      <Stack gap="md" maw={880} mx="auto">
        <PageHeader
          breadcrumbs={
            <Breadcrumbs>
              <Anchor component={Link} href="/toolboxes" size="sm">
                {t("title")}
              </Anchor>
            </Breadcrumbs>
          }
          title={detail ? detail.spec.name : t("new")}
          actions={
            detail && (
              <DeleteButton
                name={detail.spec.name}
                pending={pending}
                onConfirm={() => void remove(detail.id)}
              />
            )
          }
        />
        {detail?.publishedVersion && (
          <Alert
            title={t("published", { value: detail.publishedVersion })}
            color={
              detail.draftHash === detail.publishedHash ? "green" : "yellow"
            }
          >
            <Stack gap={4}>
              <Text size="sm">
                {t("publishedHash")}:{" "}
                <Text span ff="monospace">
                  {detail.publishedHash}
                </Text>
              </Text>
              <Text size="sm">
                {t("draftHash")}:{" "}
                <Text span ff="monospace">
                  {detail.draftHash}
                </Text>
              </Text>
              <Text size="sm">
                {detail.draftHash === detail.publishedHash
                  ? t("matchesPublished")
                  : t("definitionChanges")}
              </Text>
            </Stack>
          </Alert>
        )}
        {detail?.lastTest && (
          <Card withBorder padding="sm">
            <Text size="sm" fw={600}>
              {t("lastTest")}
            </Text>
            <Text size="sm">
              {detail.lastTest.operation}:{" "}
              <Badge
                color={detail.lastTest.passed ? "green" : "red"}
                variant="light"
              >
                {detail.lastTest.passed ? t("passed") : t("failed")}
              </Badge>
            </Text>
            <Text size="xs" c="dimmed">
              {detail.lastTest.result.request.method}{" "}
              {detail.lastTest.result.request.url}
            </Text>
            {detail.lastTest.result.error && (
              <Text size="sm" c="red">
                {detail.lastTest.result.error}
              </Text>
            )}
            {detail.lastTest.result.output && (
              <Text size="sm" ff="monospace" style={{ whiteSpace: "pre-wrap" }}>
                {detail.lastTest.result.output}
              </Text>
            )}
          </Card>
        )}

        <Group grow align="flex-start">
          <TextInput
            label={t("name")}
            value={draft.name}
            onChange={(event) => set({ name: event.currentTarget.value })}
            error={issues.name}
            required
          />
          <TextInput
            label={t("prefix")}
            value={draft.prefix}
            onChange={(event) => set({ prefix: event.currentTarget.value })}
            error={issues.prefix}
            readOnly={Boolean(id)}
            required
          />
        </Group>
        <TextInput
          label={t("description")}
          value={draft.description}
          onChange={(event) => set({ description: event.currentTarget.value })}
        />
        <Group grow align="flex-start">
          <TextInput
            label={t("category")}
            value={draft.category}
            onChange={(event) => set({ category: event.currentTarget.value })}
            error={issues.category}
          />
          <Select
            label={t("enabled")}
            data={[
              { value: "true", label: t("yes") },
              { value: "false", label: t("no") },
            ]}
            value={String(draft.enabled)}
            onChange={(value) => set({ enabled: value === "true" })}
            allowDeselect={false}
          />
        </Group>

        <Title order={2} size="h4">
          {t("source")}
        </Title>
        <Group grow align="flex-start">
          <TextInput
            label={t("sourceID")}
            value={draft.sourceID}
            readOnly
          />
          <TextInput
            label={t("sourceName")}
            value={draft.sourceName}
            onChange={(event) => set({ sourceName: event.currentTarget.value })}
          />
        </Group>
        <TextInput
          label={t("destination")}
          value={draft.baseUrl}
          onChange={(event) => set({ baseUrl: event.currentTarget.value })}
          error={issues["sources.0.baseUrl"]}
          required
        />
        <TextInput
          label={t("allowHosts")}
          value={draft.allowHosts}
          onChange={(event) => set({ allowHosts: event.currentTarget.value })}
          error={issues["sources.0.allowHosts"]}
        />
        <Group grow align="flex-start">
          <NumberInput
            label={t("timeoutMs")}
            value={draft.timeoutMs}
            onChange={(timeoutMs) => set({ timeoutMs })}
            min={1}
            allowDecimal={false}
          />
          <NumberInput
            label={t("maxRequestBytes")}
            value={draft.maxRequestBytes}
            onChange={(maxRequestBytes) => set({ maxRequestBytes })}
            min={1}
            allowDecimal={false}
          />
          <NumberInput
            label={t("maxResponseBytes")}
            value={draft.maxResponseBytes}
            onChange={(maxResponseBytes) => set({ maxResponseBytes })}
            min={1}
            allowDecimal={false}
          />
        </Group>
        <Group grow align="flex-start">
          <NumberInput
            label={t("maxRedirects")}
            value={draft.maxRedirects}
            onChange={(maxRedirects) => set({ maxRedirects })}
            min={0}
            allowDecimal={false}
          />
          <NumberInput
            label={t("retries")}
            value={draft.retries}
            onChange={(retries) => set({ retries })}
            min={0}
            allowDecimal={false}
          />
          <NumberInput
            label={t("rateLimit")}
            value={draft.rateLimitPerMinute}
            onChange={(rateLimitPerMinute) => set({ rateLimitPerMinute })}
            min={0}
            allowDecimal={false}
          />
        </Group>

        <Title order={2} size="h4">
          {t("credentials")}
        </Title>
        <Text size="sm" c="dimmed">
          {t("credentialHint")}
        </Text>
        {draft.credentials.map((credential, index) => (
          <Card key={index} withBorder padding="sm">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text size="sm" fw={600}>
                  {t("credential")}
                </Text>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  aria-label={t("removeCredential")}
                  onClick={() =>
                    set({
                      credentials: draft.credentials.filter(
                        (_, at) => at !== index,
                      ),
                    })
                  }
                >
                  <IconTrash size={16} aria-hidden />
                </ActionIcon>
              </Group>
              <Group grow align="flex-start">
                <TextInput
                  label={t("secretName")}
                  value={credential.secret}
                  onChange={(event) =>
                    setCredential(index, { secret: event.currentTarget.value })
                  }
                  error={issues[`sources.0.credentials.${index}.secret`]}
                />
                <TextInput
                  label={t("header")}
                  value={credential.header}
                  onChange={(event) =>
                    setCredential(index, { header: event.currentTarget.value })
                  }
                  error={issues[`sources.0.credentials.${index}.header`]}
                />
                <TextInput
                  label={t("headerPrefix")}
                  value={credential.prefix}
                  onChange={(event) =>
                    setCredential(index, { prefix: event.currentTarget.value })
                  }
                />
              </Group>
              <Group grow align="flex-start">
                <TextInput
                  label={t("credentialHost")}
                  value={credential.host}
                  onChange={(event) =>
                    setCredential(index, { host: event.currentTarget.value })
                  }
                  error={issues[`sources.0.credentials.${index}.host`]}
                />
                <Select
                  label={t("scheme")}
                  data={["http", "https"]}
                  value={credential.scheme}
                  onChange={(value) =>
                    setCredential(index, {
                      scheme: value === "http" ? "http" : "https",
                    })
                  }
                  error={issues[`sources.0.credentials.${index}.scheme`]}
                  allowDeselect={false}
                />
              </Group>
            </Stack>
          </Card>
        ))}
        <Button
          variant="light"
          leftSection={<IconPlus size={16} aria-hidden />}
          onClick={() =>
            set({
              credentials: [
                ...draft.credentials,
                {
                  secret: "",
                  header: "Authorization",
                  prefix: "Bearer ",
                  host: "",
                  scheme: draft.baseUrl.startsWith("http://")
                    ? "http"
                    : "https",
                },
              ],
            })
          }
        >
          {t("addCredential")}
        </Button>

        <Title order={2} size="h4">
          {t("operations")}
        </Title>
        {draft.operations.map((operation, index) => (
          <Card key={index} withBorder padding="sm">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text size="sm" fw={600}>
                  {operation.name || t("operation")}
                </Text>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  aria-label={t("removeOperation")}
                  onClick={() =>
                    set({
                      operations: draft.operations.filter(
                        (_, at) => at !== index,
                      ),
                    })
                  }
                >
                  <IconTrash size={16} aria-hidden />
                </ActionIcon>
              </Group>
              <Group grow align="flex-start">
                <TextInput
                  label={t("operationName")}
                  value={operation.name}
                  onChange={(event) =>
                    setOperation(index, { name: event.currentTarget.value })
                  }
                  error={issues[`sources.0.operations.${index}.name`]}
                />
                <TextInput
                  label={t("operationPath")}
                  value={operation.path}
                  onChange={(event) =>
                    setOperation(index, { path: event.currentTarget.value })
                  }
                  error={issues[`sources.0.operations.${index}.path`]}
                />
              </Group>
              <TextInput
                label={t("operationDescription")}
                value={operation.description}
                onChange={(event) =>
                  setOperation(index, {
                    description: event.currentTarget.value,
                  })
                }
                error={issues[`sources.0.operations.${index}.description`]}
              />
              <Group grow align="flex-start">
                <Select
                  label={t("method")}
                  data={Toolbox.HttpMethod.options}
                  value={operation.method}
                  onChange={(value) =>
                    setOperation(index, {
                      method: Toolbox.HttpMethod.parse(value),
                    })
                  }
                  allowDeselect={false}
                />
                <Select
                  label={t("risk")}
                  data={Toolbox.Risk.options.map((value) => ({
                    value,
                    label: t(`risks.${value}`),
                  }))}
                  value={operation.risk}
                  onChange={(value) =>
                    setOperation(index, { risk: Toolbox.Risk.parse(value) })
                  }
                  allowDeselect={false}
                />
                <TextInput
                  label={t("permissionDefault")}
                  value={t(`actions.${permissionDefault(operation.risk)}`)}
                  readOnly
                />
              </Group>
              {operation.risk === "destructive" && (
                <Text size="xs" c="dimmed">
                  {t("destructiveNeverRemembered")}
                </Text>
              )}
              <Textarea
                label={t("parameters")}
                value={operation.parameters}
                onChange={(event) =>
                  setOperation(index, { parameters: event.currentTarget.value })
                }
                error={issues[`sources.0.operations.${index}.parameters`]}
                autosize
                minRows={3}
                ff="monospace"
              />
              <Group grow align="flex-start">
                <Textarea
                  label={t("fixedQuery")}
                  value={operation.fixedQuery}
                  onChange={(event) =>
                    setOperation(index, {
                      fixedQuery: event.currentTarget.value,
                    })
                  }
                  error={issues[`sources.0.operations.${index}.fixed.query`]}
                  autosize
                  minRows={2}
                  ff="monospace"
                />
                <Stack gap="xs">
                  <TextInput
                    label={t("select")}
                    value={operation.select}
                    onChange={(event) =>
                      setOperation(index, { select: event.currentTarget.value })
                    }
                  />
                  <NumberInput
                    label={t("maxBytes")}
                    value={operation.maxBytes}
                    onChange={(maxBytes) => setOperation(index, { maxBytes })}
                    min={1}
                    allowDecimal={false}
                  />
                </Stack>
              </Group>
            </Stack>
          </Card>
        ))}
        <Button
          variant="light"
          leftSection={<IconPlus size={16} aria-hidden />}
          onClick={() =>
            set({
              operations: [...draft.operations, { ...emptyOperation() }],
            })
          }
        >
          {t("addOperation")}
        </Button>

        {error && (
          <Alert color="red" title={tCommon("saveFailed")}>
            {error}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={pending}>
            {tCommon("save")}
          </Button>
          <Button
            variant="default"
            disabled={!id}
            onClick={() => void validate()}
          >
            {t("validate")}
          </Button>
          <Button
            variant="default"
            disabled={!id}
            onClick={() => void publish()}
          >
            {t("publish")}
          </Button>
          {saved && (
            <Text role="status" size="sm" c="dimmed">
              {tCommon("saved")}
            </Text>
          )}
        </Group>
        {validation && (
          <Alert
            color={validation.ok ? "green" : "red"}
            title={validation.ok ? t("valid") : t("invalid")}
          >
            {validation.ok ? (
              <List size="sm">
                {validation.tools.map((tool) => (
                  <List.Item key={tool.toolName}>
                    {tool.toolName}{" "}
                    <Text span ff="monospace" size="xs">
                      {tool.hash}
                    </Text>
                  </List.Item>
                ))}
              </List>
            ) : (
              <List size="sm">
                {validation.errors.map((found, index) => (
                  <List.Item key={index}>
                    {found.path.join(".")}: {found.message}
                  </List.Item>
                ))}
              </List>
            )}
          </Alert>
        )}

        <Title order={2} size="h4">
          {t("testTitle")}
        </Title>
        <Group grow align="flex-start">
          <Select
            label={t("testOperation")}
            data={draft.operations
              .map((operation) => operation.name)
              .filter(Boolean)}
            value={testOperation}
            onChange={(value) => {
              setTestOperation(value ?? "");
              setConfirmation(undefined);
              setTestResult(undefined);
            }}
            allowDeselect={false}
          />
          <Textarea
            label={t("testArguments")}
            value={testArguments}
            onChange={(event) => {
              setTestArguments(event.currentTarget.value);
              setConfirmation(undefined);
              setTestResult(undefined);
            }}
            error={argumentsIssue}
            autosize
            minRows={2}
            ff="monospace"
          />
        </Group>
        {testIssue && <Alert color="red">{testIssue}</Alert>}
        <Button
          variant="default"
          disabled={!id}
          onClick={() => void previewTest()}
        >
          {t("test")}
        </Button>
        {activeConfirmation && (
          <Card withBorder padding="sm">
            <Stack gap={4}>
              <Alert color="yellow" title={t("confirmRequest")}>
                <Text size="sm">{t("confirmHint")}</Text>
              </Alert>
              <Text
                size="sm"
                ff="monospace"
                style={{ whiteSpace: "pre-wrap" }}
              >
                {activeConfirmation.result.request.method}{" "}
                {activeConfirmation.result.request.url}
              </Text>
              {Object.entries(activeConfirmation.result.request.headers).map(
                ([name, value]) => (
                  <Text key={name} size="sm" ff="monospace">
                    {name}: {value}
                  </Text>
                ),
              )}
              {activeConfirmation.result.request.body !== undefined && (
                <Text
                  size="sm"
                  ff="monospace"
                  style={{ whiteSpace: "pre-wrap" }}
                >
                  {JSON.stringify(activeConfirmation.result.request.body)}
                </Text>
              )}
              <Group>
                <Button color="red" onClick={() => void confirmTest()}>
                  {t("confirmTest")}
                </Button>
              </Group>
            </Stack>
          </Card>
        )}
        {testResult && (
          <Card withBorder padding="sm">
            <Stack gap={4}>
              <Text size="sm">
                <Badge
                  color={testResult.passed ? "green" : "red"}
                  variant="light"
                >
                  {testResult.passed ? t("passed") : t("failed")}
                </Badge>
              </Text>
              <Text size="xs" c="dimmed">
                {testResult.request.method} {testResult.request.url}
              </Text>
              {testResult.error && (
                <Text size="sm" c="red">
                  {testResult.error}
                </Text>
              )}
              {testResult.output && (
                <Text
                  size="sm"
                  ff="monospace"
                  style={{ whiteSpace: "pre-wrap" }}
                >
                  {testResult.output}
                </Text>
              )}
            </Stack>
          </Card>
        )}

        {versions.length > 0 && (
          <>
            <Title order={2} size="h4">
              {t("versions")}
            </Title>
            <Stack gap="xs">
              {versions.map((version) => (
                <Group key={version.version} justify="space-between">
                  <Text size="sm">
                    v{version.version} · {version.status} ·{" "}
                    <Text span ff="monospace" size="xs">
                      {version.hash}
                    </Text>
                    {version.revertedFrom !== null &&
                      ` · ${t("revertedFrom")} v${version.revertedFrom}`}
                  </Text>
                  {version.status === "published" &&
                    version.version !== detail?.publishedVersion && (
                      <Button
                        size="xs"
                        variant="default"
                        loading={pending}
                        onClick={() => void rollback(version.version)}
                      >
                        {t("rollback")}
                      </Button>
                    )}
                </Group>
              ))}
            </Stack>
          </>
        )}
      </Stack>
    </form>
  );
}
