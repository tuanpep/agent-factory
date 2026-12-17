"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import type { OpenApi } from "@xone/contracts/openapi";
import { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useAuth } from "../auth/auth-context";
import { DeleteButton } from "../components/delete-button";
import { client } from "../lib/client";
import { toIssues, type Issues } from "../lib/issues";
import { useAction } from "../lib/use-request";
import {
  canApprove,
  canDirectPublish,
  canSubmit,
  decideReviewInput,
  isAdmin,
  ownsToolbox,
  reviewStateColor,
  submitReviewInput,
} from "./review";
import { diffSpecs, diffTools, rollbackImpact } from "./toolbox-diff";
import {
  afterDraftSave,
  afterPublishedChange,
  conflictFromFailure,
  emptyDraft,
  emptyOperation,
  permissionDefault,
  testFingerprint,
  toDraft,
  toInput,
  type CredentialDraft,
  type ExpectedVersions,
  type OperationDraft,
  type ToolboxDraft,
} from "./toolbox-form";

export function ToolboxEditor({
  detail,
  versions,
  reviews,
  onSaved,
  onReload,
}: {
  /** Undefined while creating. */
  detail?: Toolbox.Detail;
  versions: Toolbox.VersionSummary[];
  reviews: ToolboxReview.Record[];
  onSaved: () => void;
  /** Reloads a fresh copy of the toolbox and remounts this editor. */
  onReload: () => void;
}) {
  const t = useTranslations("Toolboxes");
  const tCommon = useTranslations("Common");
  const { user } = useAuth();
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
  const [conflict, setConflict] = useState<Toolbox.Conflict>();
  const [versionDetail, setVersionDetail] = useState<{
    version: Toolbox.VersionDetail;
    previous?: Toolbox.VersionDetail;
  }>();
  const [expected, setExpected] = useState<ExpectedVersions>(() => ({
    draftVersion: detail?.draftVersion,
    publishedVersion: detail?.publishedVersion ?? null,
  }));
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string>();
  const [importResult, setImportResult] = useState<OpenApi.Result>();
  const [importSelection, setImportSelection] = useState<string[]>([]);
  const [reviewNote, setReviewNote] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [reviewIssues, setReviewIssues] = useState<Issues>({});
  const { pending, error, run, runDetailed } = useAction();
  const versionAction = useAction();
  const importAction = useAction();
  const reviewAction = useAction();
  const id = detail?.id;

  const set = (patch: Partial<ToolboxDraft>) => {
    setSaved(false);
    setConflict(undefined);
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

  function showFailure(cause: unknown) {
    const parsed = conflictFromFailure(cause);
    if (!parsed) return;
    setConflict(parsed);
    setIssues(toIssues(parsed.fields));
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setConfirmation(undefined);
    setTestResult(undefined);
    const found = toInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await runDetailed(() =>
      id
        ? client.toolbox.update(id, {
            ...found.input,
            expectedDraftVersion: expected.draftVersion,
          })
        : client.toolbox.create(found.input),
    );
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    setConflict(undefined);
    if (id) {
      setExpected((current) => afterDraftSave(current, done.value));
      setSaved(true);
      onSaved();
      return;
    }
    setDraft(emptyDraft());
    router.push(`/toolboxes/${done.value.id}`);
  }

  async function saveThen<T>(
    action: (toolboxID: string, saved: Toolbox.Detail) => Promise<T>,
  ): Promise<T | undefined> {
    if (!id) return undefined;
    setConfirmation(undefined);
    setTestResult(undefined);
    const found = toInput(draft);
    setIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return undefined;
    const done = await runDetailed(async () => {
      const saved = await client.toolbox.update(id, {
        ...found.input,
        expectedDraftVersion: expected.draftVersion,
      });
      setExpected((current) => afterDraftSave(current, saved));
      return action(id, saved);
    });
    if ("failure" in done) {
      showFailure(done.failure);
      return undefined;
    }
    setConflict(undefined);
    return done.value;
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
    if (draft.sourceType !== "api") return;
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
    if (!id || !confirmation || draft.sourceType !== "api") return;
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
    const publishedExpectation = expected.publishedVersion;
    const result = await saveThen((toolboxID, saved) =>
      client.toolbox.publish(toolboxID, {
        expectedDraftVersion: saved.draftVersion,
        expectedPublishedVersion: publishedExpectation,
      }),
    );
    if (!result) return;
    setExpected((current) => afterPublishedChange(current, result));
    setSaved(true);
    onSaved();
  }

  async function rollback(version: number) {
    if (!id) return;
    setConfirmation(undefined);
    const done = await runDetailed(() =>
      client.toolbox.rollback(id, {
        version,
        expectedDraftVersion: expected.draftVersion,
        expectedPublishedVersion: expected.publishedVersion,
      }),
    );
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    setExpected((current) => afterPublishedChange(current, done.value));
    setConflict(undefined);
    onSaved();
  }

  async function submitReview() {
    if (!id) return;
    setConfirmation(undefined);
    const found = submitReviewInput(reviewNote, expected);
    setReviewIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await reviewAction.runDetailed(() =>
      client.toolbox.submit(id, found.input),
    );
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    setConflict(undefined);
    setReviewNote("");
    onSaved();
  }

  async function decideReview(kind: "approve" | "reject") {
    if (!id || !detail?.review) return;
    const review = detail.review;
    setConfirmation(undefined);
    const found = decideReviewInput(decisionNote, {
      draftVersion: expected.draftVersion ?? review.version,
      publishedVersion: expected.publishedVersion,
    });
    setReviewIssues("issues" in found ? found.issues : {});
    if ("issues" in found) return;
    const done = await reviewAction.runDetailed(
      async (): Promise<{ approved?: Toolbox.Detail }> => {
        if (kind === "approve") {
          return {
            approved: await client.toolbox.approve(id, review.id, found.input),
          };
        }
        await client.toolbox.reject(id, review.id, found.input);
        return {};
      },
    );
    if ("failure" in done) {
      showFailure(done.failure);
      return;
    }
    setConflict(undefined);
    setDecisionNote("");
    if (done.value.approved) {
      const approved = done.value.approved;
      setExpected((current) => afterPublishedChange(current, approved));
    }
    onSaved();
  }

  async function showVersion(version: number) {
    if (!id) return;
    const done = await versionAction.run(async () => {
      const [selected, previous] = await Promise.all([
        client.toolbox.version(id, version),
        version > 1
          ? client.toolbox.version(id, version - 1)
          : Promise.resolve(undefined),
      ]);
      return { version: selected, previous };
    });
    if (done) setVersionDetail(done.value);
  }

  async function remove(toolboxID: string) {
    if (await run(() => client.toolbox.remove(toolboxID)))
      router.push("/toolboxes");
  }

  function parseImportDocument() {
    try {
      const parsed: unknown = JSON.parse(importText.trim());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("Enter an OpenAPI JSON object.");
      setImportError(undefined);
      return parsed;
    } catch (cause) {
      setImportError(
        cause instanceof Error
          ? cause.message
          : "Enter an OpenAPI JSON object.",
      );
      return undefined;
    }
  }

  async function inspectImport() {
    if (!id) return;
    const document = parseImportDocument();
    if (!document) return;
    const done = await importAction.runDetailed(() =>
      client.toolbox.import(id, { document }),
    );
    if ("failure" in done) return;
    setImportResult(done.value);
    setImportSelection([]);
  }

  async function addImported() {
    if (!id || !importResult) return;
    const document = parseImportDocument();
    if (!document) return;
    const done = await importAction.runDetailed(() =>
      client.toolbox.import(id, {
        document,
        operations: importSelection,
        expectedDraftVersion: expected.draftVersion ?? detail?.draftVersion,
      }),
    );
    if ("failure" in done) return;
    setDraft(toDraft(done.value.detail.spec));
    setExpected((current) => afterDraftSave(current, done.value.detail));
    setIssues({});
    setSaved(true);
    setImportResult(undefined);
    setImportText("");
    setImportSelection([]);
    setImportError(undefined);
    onSaved();
  }

  function toggleImport(key: string, checked: boolean) {
    setImportSelection((last) =>
      checked ? [...last, key] : last.filter((entry) => entry !== key),
    );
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
  const canPublish = canDirectPublish(user, detail);
  const showSubmit =
    detail !== undefined && !isAdmin(user) && ownsToolbox(user, detail.ownerID);
  const canSubmitNow = canSubmit(user, detail);
  const canDecide = canApprove(user, detail?.review);
  const adminOnContributorToolbox =
    detail !== undefined &&
    isAdmin(user) &&
    detail.ownerID !== null &&
    detail.ownerID !== user.id;
  const contributorOnOther =
    detail !== undefined &&
    !isAdmin(user) &&
    !ownsToolbox(user, detail.ownerID);

  return (
    <form onSubmit={save} noValidate>
      <Stack gap="md" maw={1040}>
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
        {conflict && (
          <Alert color="red" title={t("conflict")}>
            <Stack gap={4}>
              <Text size="sm">
                {t("conflictHint", {
                  draft: conflict.current.draftVersion,
                  published:
                    conflict.current.publishedVersion === null
                      ? t("unpublished")
                      : `v${conflict.current.publishedVersion}`,
                })}
              </Text>
              <List size="sm">
                {conflict.fields.map((field, index) => (
                  <List.Item key={index}>
                    {field.path.join(".")}: {field.message}
                  </List.Item>
                ))}
              </List>
              <Group>
                <Button size="xs" variant="default" onClick={onReload}>
                  {t("reload")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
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
        {detail && (
          <Card withBorder padding="sm">
            <Stack gap="xs">
              <Group justify="space-between" align="flex-start">
                <Title order={2} size="h4">
                  {t("reviewTitle")}
                </Title>
                <Badge
                  variant="light"
                  color={reviewStateColor(detail.reviewState)}
                >
                  {t(`reviewStates.${detail.reviewState ?? "none"}`)}
                </Badge>
              </Group>
              {detail.review ? (
                <Stack gap={4}>
                  <Text size="sm">
                    {t("reviewSubmitter", {
                      name: detail.review.submitterName,
                    })}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t("reviewSubmittedAt", {
                      value: detail.review.createdAt,
                    })}
                  </Text>
                  {detail.review.note && (
                    <Text size="sm">
                      {t("reviewNote")}: {detail.review.note}
                    </Text>
                  )}
                  {detail.review.reviewerName && (
                    <Text size="sm">
                      {t("reviewReviewer", {
                        name: detail.review.reviewerName,
                      })}
                    </Text>
                  )}
                  {detail.review.decidedAt && (
                    <Text size="xs" c="dimmed">
                      {t("reviewDecidedAt", {
                        value: detail.review.decidedAt,
                      })}
                    </Text>
                  )}
                  {detail.review.decisionNote && (
                    <Text size="sm">
                      {t("reviewDecisionNote")}: {detail.review.decisionNote}
                    </Text>
                  )}
                  {detail.review.publishedVersion !== null && (
                    <Text size="sm">
                      {t("reviewPublishedVersion", {
                        value: detail.review.publishedVersion,
                      })}
                    </Text>
                  )}
                </Stack>
              ) : (
                <Text size="sm" c="dimmed">
                  {t("noReview")}
                </Text>
              )}
              {showSubmit && (
                <Stack gap="xs">
                  <Textarea
                    label={t("submitNote")}
                    value={reviewNote}
                    onChange={(event) =>
                      setReviewNote(event.currentTarget.value)
                    }
                    error={reviewIssues.note}
                    maxLength={500}
                    autosize
                    minRows={2}
                  />
                  {reviewIssues.expectedDraftVersion && (
                    <Alert color="red">
                      {reviewIssues.expectedDraftVersion}
                    </Alert>
                  )}
                  <Group>
                    <Button
                      variant="default"
                      loading={reviewAction.pending}
                      disabled={!canSubmitNow || reviewAction.pending}
                      onClick={() => void submitReview()}
                    >
                      {t("submitForReview")}
                    </Button>
                  </Group>
                </Stack>
              )}
              {adminOnContributorToolbox && (
                <Alert color="blue">
                  {detail.review?.state === "pending"
                    ? t("adminReviewHint")
                    : t("adminNoReviewHint")}
                </Alert>
              )}
              {contributorOnOther && (
                <Alert color="yellow">{t("ownerOnlyHint")}</Alert>
              )}
              {canDecide && detail.review && (
                <Stack gap="xs">
                  <Textarea
                    label={t("decisionNote")}
                    value={decisionNote}
                    onChange={(event) =>
                      setDecisionNote(event.currentTarget.value)
                    }
                    error={reviewIssues.note}
                    maxLength={500}
                    autosize
                    minRows={2}
                  />
                  <Group>
                    <Button
                      color="green"
                      loading={reviewAction.pending}
                      disabled={reviewAction.pending}
                      onClick={() => void decideReview("approve")}
                    >
                      {t("approve")}
                    </Button>
                    <Button
                      color="red"
                      variant="default"
                      disabled={reviewAction.pending}
                      onClick={() => void decideReview("reject")}
                    >
                      {t("reject")}
                    </Button>
                  </Group>
                </Stack>
              )}
              {reviewAction.error && (
                <Alert color="red">{reviewAction.error}</Alert>
              )}
              {reviews.length > 0 && (
                <Stack gap={4}>
                  <Text size="sm" fw={500}>
                    {t("reviewHistory")}
                  </Text>
                  {reviews.map((record) => (
                    <Text key={record.id} size="xs" c="dimmed">
                      {t("reviewHistoryVersion", { version: record.version })} ·{" "}
                      {t(`reviewStates.${record.state}`)} ·{" "}
                      {record.submitterName} · {record.createdAt}
                      {record.reviewerName ? ` · ${record.reviewerName}` : ""}
                    </Text>
                  ))}
                </Stack>
              )}
            </Stack>
          </Card>
        )}
        {detail && draft.sourceType === "api" && (
          <Card withBorder padding="sm">
            <Stack gap="xs">
              <Title order={2} size="h4">
                {t("importTitle")}
              </Title>
              <Text size="xs" c="dimmed">
                {t("importHint")}
              </Text>
              <Textarea
                label={t("importJson")}
                value={importText}
                onChange={(event) => setImportText(event.currentTarget.value)}
                error={importError}
                autosize
                minRows={4}
                ff="monospace"
              />
              <Group>
                <Button
                  variant="default"
                  loading={importAction.pending}
                  onClick={() => void inspectImport()}
                >
                  {t("inspect")}
                </Button>
              </Group>
              {importAction.error && (
                <Alert color="red">{importAction.error}</Alert>
              )}
              {importResult && (
                <Stack gap="xs">
                  <Text size="sm" fw={500}>
                    {importResult.info.title}
                    {importResult.info.version
                      ? ` · ${importResult.info.version}`
                      : ""}
                  </Text>
                  {importResult.info.baseUrl && (
                    <Text size="xs" c="dimmed">
                      {t("importBaseUrl")}: {importResult.info.baseUrl}
                    </Text>
                  )}
                  {importResult.warnings.length > 0 && (
                    <Alert
                      color="yellow"
                      title={t("importWarnings", {
                        count: importResult.warnings.length,
                      })}
                    >
                      <List size="sm">
                        {importResult.warnings.map((warning, index) => (
                          <List.Item key={index}>
                            {warning.path.join(".")}: {warning.message}
                          </List.Item>
                        ))}
                      </List>
                    </Alert>
                  )}
                  <Text size="sm" fw={500}>
                    {t("importOperations", {
                      count: importResult.operations.length,
                    })}
                  </Text>
                  {importResult.operations.map((candidate) => (
                    <Card key={candidate.key} withBorder padding="xs">
                      <Stack gap={4}>
                        <Group
                          justify="space-between"
                          align="flex-start"
                          wrap="nowrap"
                        >
                          <Checkbox
                            checked={importSelection.includes(candidate.key)}
                            disabled={!candidate.compatible}
                            onChange={(event) =>
                              toggleImport(
                                candidate.key,
                                event.currentTarget.checked,
                              )
                            }
                            label={`${candidate.method} ${candidate.path} · ${candidate.name}`}
                          />
                          <Group gap="xs">
                            {candidate.category && (
                              <Badge variant="outline">
                                {candidate.category}
                              </Badge>
                            )}
                            <Badge variant="light">
                              {t(`risks.${candidate.risk}`)}
                            </Badge>
                            <Badge
                              variant="light"
                              color={candidate.compatible ? "green" : "red"}
                            >
                              {t(
                                candidate.compatible
                                  ? "compatible"
                                  : "incompatible",
                              )}
                            </Badge>
                          </Group>
                        </Group>
                        <Text size="xs" c="dimmed">
                          {candidate.description}
                        </Text>
                        {candidate.warnings.length > 0 && (
                          <List size="xs">
                            {candidate.warnings.map((warning, index) => (
                              <List.Item key={index}>
                                {warning.path.join(".")}: {warning.message}
                              </List.Item>
                            ))}
                          </List>
                        )}
                      </Stack>
                    </Card>
                  ))}
                  <Group>
                    <Button
                      disabled={!importSelection.length}
                      loading={importAction.pending}
                      onClick={() => void addImported()}
                    >
                      {t("addSelected")}
                    </Button>
                  </Group>
                </Stack>
              )}
            </Stack>
          </Card>
        )}
        {detail?.lastTest && draft.sourceType === "api" && (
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
        <Select
          label={t("sourceType")}
          data={[
            { value: "api", label: t("sourceApi") },
            { value: "native", label: t("sourceNative") },
          ]}
          value={draft.sourceType}
          onChange={(value) => {
            if (value === "native") {
              set({
                sourceType: "native",
                sourceID: "core",
                sourceName: "Core tools",
              });
              return;
            }
            set({
              sourceType: "api",
              sourceID: "api",
              sourceName: draft.sourceName || "API",
            });
          }}
          allowDeselect={false}
        />
        <Group grow align="flex-start">
          <TextInput label={t("sourceID")} value={draft.sourceID} readOnly />
          <TextInput
            label={t("sourceName")}
            value={draft.sourceName}
            onChange={(event) => set({ sourceName: event.currentTarget.value })}
          />
        </Group>
        {draft.sourceType === "native" ? (
          <>
            <MultiSelect
              label={t("nativeTools")}
              data={[...Toolbox.NATIVE_TOOLS]}
              value={draft.nativeTools}
              onChange={(nativeTools) =>
                set({ nativeTools: nativeTools as Toolbox.NativeTool[] })
              }
              error={issues["sources.0.tools"]}
            />
            <Text size="xs" c="dimmed">
              {t("coreToolsHint")}
            </Text>
          </>
        ) : (
          <TextInput
            label={t("destination")}
            value={draft.baseUrl}
            onChange={(event) => set({ baseUrl: event.currentTarget.value })}
            error={issues["sources.0.baseUrl"]}
            required
          />
        )}
        <TextInput
          label={t("allowHosts")}
          value={draft.allowHosts}
          onChange={(event) => set({ allowHosts: event.currentTarget.value })}
          error={issues["sources.0.allowHosts"]}
          {...(draft.sourceType === "native"
            ? { description: t("nativeAllowHostsHint") }
            : {})}
        />
        {draft.sourceType === "api" && (
          <>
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
                        setCredential(index, {
                          secret: event.currentTarget.value,
                        })
                      }
                      error={issues[`sources.0.credentials.${index}.secret`]}
                    />
                    <TextInput
                      label={t("header")}
                      value={credential.header}
                      onChange={(event) =>
                        setCredential(index, {
                          header: event.currentTarget.value,
                        })
                      }
                      error={issues[`sources.0.credentials.${index}.header`]}
                    />
                    <TextInput
                      label={t("headerPrefix")}
                      value={credential.prefix}
                      onChange={(event) =>
                        setCredential(index, {
                          prefix: event.currentTarget.value,
                        })
                      }
                    />
                  </Group>
                  <Group grow align="flex-start">
                    <TextInput
                      label={t("credentialHost")}
                      value={credential.host}
                      onChange={(event) =>
                        setCredential(index, {
                          host: event.currentTarget.value,
                        })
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
                  <TextInput
                    label={t("operationCategory")}
                    value={operation.category}
                    onChange={(event) =>
                      setOperation(index, {
                        category: event.currentTarget.value,
                      })
                    }
                    error={issues[`sources.0.operations.${index}.category`]}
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
                      setOperation(index, {
                        parameters: event.currentTarget.value,
                      })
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
                      error={
                        issues[`sources.0.operations.${index}.fixed.query`]
                      }
                      autosize
                      minRows={2}
                      ff="monospace"
                    />
                    <Stack gap="xs">
                      <TextInput
                        label={t("select")}
                        value={operation.select}
                        onChange={(event) =>
                          setOperation(index, {
                            select: event.currentTarget.value,
                          })
                        }
                      />
                      <NumberInput
                        label={t("maxBytes")}
                        value={operation.maxBytes}
                        onChange={(maxBytes) =>
                          setOperation(index, { maxBytes })
                        }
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
          </>
        )}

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
          {(!detail || canPublish) && (
            <Button
              variant="default"
              disabled={!id}
              onClick={() => void publish()}
            >
              {t("publish")}
            </Button>
          )}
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

        {draft.sourceType === "api" && (
          <>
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
                  {Object.entries(
                    activeConfirmation.result.request.headers,
                  ).map(([name, value]) => (
                    <Text key={name} size="sm" ff="monospace">
                      {name}: {value}
                    </Text>
                  ))}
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
          </>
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
                  <Group gap="xs">
                    <Button
                      size="xs"
                      variant="subtle"
                      loading={versionAction.pending}
                      onClick={() => void showVersion(version.version)}
                    >
                      {t("viewVersion")}
                    </Button>
                    {canPublish &&
                      version.status === "published" &&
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
                </Group>
              ))}
            </Stack>
            {versionAction.error && (
              <Alert color="red">{versionAction.error}</Alert>
            )}
            {versionDetail && (
              <VersionPanel
                version={versionDetail.version}
                previous={versionDetail.previous}
                draftSpec={detail?.spec}
                currentPublished={detail?.publishedVersion ?? null}
              />
            )}
          </>
        )}
      </Stack>
    </form>
  );
}

function VersionPanel({
  version,
  previous,
  draftSpec,
  currentPublished,
}: {
  version: Toolbox.VersionDetail;
  previous?: Toolbox.VersionDetail;
  draftSpec?: Toolbox.Spec;
  currentPublished: number | null;
}) {
  const t = useTranslations("Toolboxes");
  const previousChanges = previous
    ? diffSpecs(previous.spec, version.spec)
    : [];
  const draftChanges = draftSpec ? diffSpecs(version.spec, draftSpec) : [];
  const toolChanges = previous ? diffTools(previous.tools, version.tools) : [];
  const impact = rollbackImpact(
    version.references,
    currentPublished,
    version.version,
  );
  const references = [
    ...impact.atCurrentPublished.map((reference) => ({
      reference,
      group: t("rollbackCurrentPublished", {
        version: currentPublished ?? "?",
      }),
    })),
    ...impact.alreadyAtTarget.map((reference) => ({
      reference,
      group: t("rollbackAlreadyTarget", { version: version.version }),
    })),
    ...impact.other.map((reference) => ({
      reference,
      group: t("rollbackOther"),
    })),
  ];
  const changes = (items: ReturnType<typeof diffSpecs>) =>
    items.length === 0 ? (
      <Text size="sm" c="dimmed">
        {t("noChanges")}
      </Text>
    ) : (
      <List size="sm">
        {items.map((change) => (
          <List.Item key={change.path}>
            <Text span ff="monospace" size="xs">
              {change.path}
            </Text>
            : {change.before} → {change.after}
          </List.Item>
        ))}
      </List>
    );
  return (
    <Card withBorder padding="sm">
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600}>{t("versionDetail", { value: version.version })}</Text>
          <Badge
            variant="light"
            color={version.status === "published" ? "green" : "gray"}
          >
            {version.status}
          </Badge>
        </Group>
        <Text size="xs" c="dimmed">
          <Text span ff="monospace">
            {version.hash}
          </Text>
          {version.note ? ` · ${version.note}` : ""}
          {version.revertedFrom !== null
            ? ` · ${t("revertedFrom")} v${version.revertedFrom}`
            : ""}
        </Text>
        {previous && (
          <>
            <Text size="sm" fw={500}>
              {t("changesFromPrevious", { value: previous.version })}
            </Text>
            {changes(previousChanges)}
            {toolChanges.length > 0 && (
              <List size="sm">
                {toolChanges.map((change) => (
                  <List.Item key={change.toolName}>
                    {change.toolName}: {change.before ?? "—"} →{" "}
                    {change.after ?? "—"}
                  </List.Item>
                ))}
              </List>
            )}
          </>
        )}
        {draftSpec && (
          <>
            <Text size="sm" fw={500}>
              {t("changesVsSavedDraft")}
            </Text>
            {changes(draftChanges)}
          </>
        )}
        <Text size="sm" fw={500}>
          {t("versionTools")}
        </Text>
        {version.tools.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noChanges")}
          </Text>
        ) : (
          version.tools.map((tool) => (
            <Card key={tool.toolName} withBorder padding="xs">
              <Text size="sm" fw={500}>
                {tool.toolName}{" "}
                <Text span ff="monospace" size="xs">
                  {tool.hash}
                </Text>
              </Text>
              <Text
                size="xs"
                ff="monospace"
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
              >
                {JSON.stringify(tool.definition, null, 2)}
              </Text>
            </Card>
          ))
        )}
        <Text size="sm" fw={500}>
          {t("versionTests")}
        </Text>
        {version.tests.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noChanges")}
          </Text>
        ) : (
          <List size="sm">
            {version.tests.map((test) => (
              <List.Item key={test.id}>
                {test.operation}: {test.passed ? t("passed") : t("failed")} ·{" "}
                {test.result.request.method} {test.result.request.url}
              </List.Item>
            ))}
          </List>
        )}
        <Text size="sm" fw={500}>
          {t("rollbackImpact")}
        </Text>
        <Text size="xs" c="dimmed">
          {t("rollbackNote", { target: version.version })}
        </Text>
        {references.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("noReferences")}
          </Text>
        ) : (
          <List size="sm">
            {references.map(({ reference, group }) => (
              <List.Item key={`${reference.agentID}:${reference.version}`}>
                <Anchor
                  component={Link}
                  href={`/agents/${reference.agentID}`}
                  size="sm"
                >
                  {reference.agentName}
                </Anchor>{" "}
                v{reference.version} · {group}
                {reference.tools.length > 0
                  ? ` · ${reference.tools.join(", ")}`
                  : ""}
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
    </Card>
  );
}
