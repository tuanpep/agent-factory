"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  NativeSelect,
  NumberInput,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import type { AgentTest } from "@xone/contracts/agent-test";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import {
  assertionSummary,
  createAgentTestCase,
  deleteAgentTestCase,
  draftFromCase,
  emptyCaseDraft,
  emptySimpleCase,
  simpleCaseDraft,
  type SimpleCase,
  listAgentTestCases,
  runAgentTestCase,
  toCandidate,
  toCaseInput,
  updateAgentTestCase,
  type CandidateChoice,
  type CaseDraft,
  type CaseDraftIssues,
} from "../_lib/agent-tests";
import { fetchAgentVersions } from "../_lib/history";

function statusColor(
  status: AgentTest.RunStatus,
): "green" | "red" | "yellow" | "gray" {
  if (status === "passed") return "green";
  if (status === "failed" || status === "error") return "red";
  if (status === "running" || status === "pending") return "yellow";
  return "gray";
}

const monospace = {
  input: { fontFamily: "var(--mantine-font-family-monospace)" },
};

function CaseEditor({
  draft,
  issues,
  disabled,
  onChange,
}: {
  draft: CaseDraft;
  issues: CaseDraftIssues;
  disabled: boolean;
  onChange: (next: CaseDraft) => void;
}) {
  const t = useTranslations("Agents.tests");
  return (
    <Stack gap="sm">
      <TextInput
        label={t("name")}
        value={draft.name}
        onChange={(event) =>
          onChange({ ...draft, name: event.currentTarget.value })
        }
        error={issues.name}
        disabled={disabled}
        maxLength={120}
      />
      <Textarea
        label={t("task")}
        description={t("taskHint")}
        value={draft.task}
        onChange={(event) =>
          onChange({ ...draft, task: event.currentTarget.value })
        }
        error={issues.task}
        disabled={disabled}
        autosize
        minRows={2}
        maxLength={4000}
      />
      <Textarea
        label={t("assertions")}
        description={t("assertionsHint")}
        value={draft.assertionsText}
        onChange={(event) =>
          onChange({ ...draft, assertionsText: event.currentTarget.value })
        }
        error={issues.assertions}
        disabled={disabled}
        autosize
        minRows={4}
        styles={monospace}
      />
      {(["conversation", "script", "dataset", "approvals"] as const).map(
        (field) => (
          <Textarea
            key={field}
            label={t(field)}
            description={t(`${field}Hint`)}
            value={draft[`${field}Text`]}
            onChange={(event) =>
              onChange({
                ...draft,
                [`${field}Text`]: event.currentTarget.value,
              })
            }
            error={issues[field]}
            disabled={disabled}
            autosize
            minRows={2}
            maxRows={16}
            styles={monospace}
          />
        ),
      )}
      <Group grow align="flex-start">
        <NumberInput
          label={t("trials")}
          description={t("trialsHint")}
          placeholder="1"
          value={draft.trials}
          onChange={(value) => onChange({ ...draft, trials: value })}
          error={issues.trials}
          disabled={disabled}
          min={1}
          max={20}
          allowDecimal={false}
          allowNegative={false}
        />
        <NumberInput
          label={t("passRate")}
          description={t("passRateHint")}
          placeholder="100"
          value={draft.passPercent}
          onChange={(value) => onChange({ ...draft, passPercent: value })}
          error={issues.passRate}
          disabled={disabled || Number(draft.trials || 1) <= 1}
          min={1}
          max={100}
          allowNegative={false}
          suffix="%"
        />
      </Group>
    </Stack>
  );
}

/** A case as a question and what its answer should say. */
function SimpleCaseEditor({
  value,
  issues,
  disabled,
  onChange,
}: {
  value: SimpleCase;
  issues: CaseDraftIssues;
  disabled: boolean;
  onChange: (next: SimpleCase) => void;
}) {
  const t = useTranslations("Agents.tests.simple");
  return (
    <Stack gap="sm">
      <Textarea
        label={t("question")}
        value={value.question}
        onChange={(event) =>
          onChange({ ...value, question: event.currentTarget.value })
        }
        error={issues.task}
        disabled={disabled}
        autosize
        minRows={2}
      />
      <TextInput
        label={t("contains")}
        description={t("containsHint")}
        value={value.contains}
        onChange={(event) =>
          onChange({ ...value, contains: event.currentTarget.value })
        }
        disabled={disabled}
      />
      <TextInput
        label={t("excludes")}
        value={value.excludes}
        onChange={(event) =>
          onChange({ ...value, excludes: event.currentTarget.value })
        }
        disabled={disabled}
      />
      <Checkbox
        label={t("refuses")}
        checked={value.refuses}
        onChange={(event) =>
          onChange({ ...value, refuses: event.currentTarget.checked })
        }
        disabled={disabled}
      />
    </Stack>
  );
}

const percent = (rate: number) => Math.round(rate * 100);

/** What the user and the agent said, and why the conversation ended. */
function Transcript({
  transcript,
  title,
}: {
  transcript: AgentTest.Transcript;
  title: string;
}) {
  const t = useTranslations("Agents.tests");
  return (
    <Stack gap={4}>
      <Text size="sm" fw={600}>
        {title}
      </Text>
      <Text size="xs" c="dimmed">
        {t(`transcript.ended.${transcript.ended}`)}
      </Text>
      <List size="sm" spacing={4} aria-label={title}>
        {transcript.turns.map((turn, index) => (
          <List.Item key={index}>
            <Text size="sm">{t("transcript.user", { text: turn.user })}</Text>
            <Text size="sm" c="dimmed">
              {t("transcript.agent", { text: turn.answer })}
            </Text>
          </List.Item>
        ))}
      </List>
    </Stack>
  );
}

/** Pass rate, spread and each trial of a case that ran more than once. */
function Trials({ repetition }: { repetition: AgentTest.Repetition }) {
  const t = useTranslations("Agents.tests");
  const { requested, trials, spread } = repetition;
  const passed = trials.filter((trial) => trial.status === "passed").length;
  const rows = spread
    ? [
        { key: "latency", values: spread.latencyMs, digits: 0 },
        { key: "tokens", values: spread.tokens, digits: 0 },
        ...(spread.cost
          ? [{ key: "cost", values: spread.cost, digits: 4 }]
          : []),
      ]
    : [];
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t("repetition.passRate", {
          value: percent(repetition.passRate),
          used: passed,
          total: trials.length,
          max: percent(repetition.requiredPassRate),
        })}
      </Text>
      {trials.length < requested && (
        <Text size="xs" c="dimmed">
          {t("repetition.stopped", {
            used: trials.length,
            total: requested,
          })}
        </Text>
      )}
      <Group gap={4} aria-label={t("repetition.trials")}>
        {trials.map((trial, index) => (
          <Badge
            key={index}
            size="sm"
            variant="light"
            color={statusColor(trial.status)}
            title={trial.error}
          >
            {t("repetition.trial", {
              number: index + 1,
              status: t(`status.${trial.status}`),
            })}
          </Badge>
        ))}
      </Group>
      {trials.map(
        (trial, index) =>
          trial.transcript && (
            <Transcript
              key={index}
              transcript={trial.transcript}
              title={t("transcript.trial", { number: index + 1 })}
            />
          ),
      )}
      {rows.length > 0 && (
        <Table aria-label={t("repetition.spread")}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("repetition.spread")}</Table.Th>
              <Table.Th>{t("repetition.min")}</Table.Th>
              <Table.Th>{t("repetition.mean")}</Table.Th>
              <Table.Th>{t("repetition.max")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.key}>
                <Table.Th scope="row">{t(`repetition.${row.key}`)}</Table.Th>
                {[row.values.min, row.values.mean, row.values.max].map(
                  (value, index) => (
                    <Table.Td key={index}>{value.toFixed(row.digits)}</Table.Td>
                  ),
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}

function RunResults({
  run,
  assertions,
}: {
  run: AgentTest.Run;
  assertions: AgentTest.Assertion[];
}) {
  const t = useTranslations("Agents.tests");
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge variant="light" color={statusColor(run.status)}>
          {t(`status.${run.status}`)}
        </Badge>
        <Text size="xs" c="dimmed">
          {t(`model.${run.model}`)}
        </Text>
        {run.caseRevision !== undefined && run.fixtureRevision && (
          <Text size="xs" c="dimmed">
            {t("revisions", {
              case: run.caseRevision,
              dataset: run.fixtureRevision.revision,
            })}
          </Text>
        )}
      </Group>
      {run.repetition && <Trials repetition={run.repetition} />}
      {run.transcript && (
        <Transcript transcript={run.transcript} title={t("transcript.title")} />
      )}
      {run.error && (
        <Alert color="red" role="alert">
          {run.error}
        </Alert>
      )}
      {run.unmatched && (
        <Alert color="yellow">
          {t("unmatched", { calls: run.unmatched.join(", ") })}
        </Alert>
      )}
      {run.results.length > 0 && (
        <List size="sm" spacing={4}>
          {run.results.map((result) => {
            const assertion = assertions[result.index];
            const label = assertion
              ? assertionSummary(assertion)
              : t("assertionIndex", { count: result.index + 1 });
            return (
              <List.Item key={result.index}>
                <Group gap="xs" wrap="nowrap" align="flex-start">
                  <Badge
                    size="sm"
                    variant="light"
                    color={result.passed ? "green" : "red"}
                  >
                    {result.passed ? t("passed") : t("failed")}
                  </Badge>
                  <Stack gap={0}>
                    <Text size="sm">
                      {label}
                      {result.message ? ` — ${result.message}` : ""}
                    </Text>
                    {!result.passed && result.expected !== undefined && (
                      <Text size="xs" c="dimmed">
                        {t("expected", { value: result.expected })}
                      </Text>
                    )}
                    {!result.passed && result.actual !== undefined && (
                      <Text size="xs" c="dimmed">
                        {t("actual", { value: result.actual })}
                      </Text>
                    )}
                  </Stack>
                </Group>
              </List.Item>
            );
          })}
        </List>
      )}
    </Stack>
  );
}

function CaseCard({
  agentID,
  entry,
  versions,
  readOnly,
  draftBlocker,
  onChanged,
}: {
  agentID: string;
  entry: AgentTest.Case;
  versions: { version: number }[];
  readOnly: boolean;
  draftBlocker?: () => string | undefined;
  onChanged: () => void;
}) {
  const t = useTranslations("Agents.tests");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<CaseDraft>(() => draftFromCase(entry));
  const [issues, setIssues] = useState<CaseDraftIssues>({});
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [run, setRun] = useState<AgentTest.Run>();
  const [candidate, setCandidate] = useState<CandidateChoice>({
    kind: "draft",
  });
  const [model, setModel] = useState<AgentTest.Model>("scripted");

  const messages = caseMessages(t);

  async function act(work: () => Promise<void>) {
    setPending(true);
    setError(undefined);
    try {
      await work();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function save() {
    const found = toCaseInput(draft, messages);
    if ("issues" in found) {
      setIssues(found.issues);
      return;
    }
    setIssues({});
    await act(async () => {
      await updateAgentTestCase(agentID, entry.id, found.input);
      setEditing(false);
      onChanged();
    });
  }

  async function remove() {
    await act(async () => {
      await deleteAgentTestCase(agentID, entry.id);
      onChanged();
    });
  }

  async function runCase() {
    const blocked = candidate.kind === "draft" ? draftBlocker?.() : undefined;
    if (blocked) {
      setRun(undefined);
      setError(blocked);
      return;
    }
    await act(async () => {
      const result = await runAgentTestCase(agentID, {
        caseID: entry.id,
        candidate: toCandidate(candidate),
        model,
      });
      setRun(result);
    });
  }

  const versionOptions = [
    { value: "draft", label: t("candidate.draft") },
    ...versions.map((version) => ({
      value: String(version.version),
      label: t("candidate.version", { version: version.version }),
    })),
  ];

  return (
    <Card withBorder padding="sm" radius="sm">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={2}>
            <Text size="sm" fw={600}>
              {entry.name}
            </Text>
            {!editing && (
              <Text size="xs" c="dimmed" lineClamp={2}>
                {entry.task}
              </Text>
            )}
          </Stack>
          {!readOnly && (
            <Group gap="xs">
              {editing ? (
                <>
                  <Button
                    type="button"
                    size="xs"
                    loading={pending}
                    disabled={pending}
                    onClick={() => void save()}
                  >
                    {t("save")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={pending}
                    onClick={() => {
                      setDraft(draftFromCase(entry));
                      setIssues({});
                      setEditing(false);
                    }}
                  >
                    {t("cancelEdit")}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={pending}
                    onClick={() => {
                      setDraft(draftFromCase(entry));
                      setEditing(true);
                    }}
                  >
                    {t("edit")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="subtle"
                    color="red"
                    disabled={pending}
                    onClick={() => void remove()}
                  >
                    {t("remove")}
                  </Button>
                </>
              )}
            </Group>
          )}
        </Group>

        {editing ? (
          <CaseEditor
            draft={draft}
            issues={issues}
            disabled={pending || readOnly}
            onChange={(next) => {
              setDraft(next);
              setIssues({});
            }}
          />
        ) : (
          <Stack gap="xs">
            {entry.conversation && (
              <Text size="xs" c="dimmed">
                {entry.conversation.type === "scripted"
                  ? t("conversationScripted", {
                      count: entry.conversation.turns.length + 1,
                    })
                  : t("conversationSimulated", {
                      text: entry.conversation.goal,
                      count: entry.conversation.maxTurns,
                    })}
              </Text>
            )}
            <Text size="xs" c="dimmed">
              {t("assertionsCount", { count: entry.assertions.length })}
            </Text>
            <List size="xs" spacing={2}>
              {entry.assertions.map((assertion, index) => (
                <List.Item key={index}>{assertionSummary(assertion)}</List.Item>
              ))}
            </List>
          </Stack>
        )}

        {!editing && (
          <Stack gap="sm">
            <Group grow align="flex-end">
              <NativeSelect
                label={t("candidate.label")}
                data={versionOptions}
                value={
                  candidate.kind === "draft"
                    ? "draft"
                    : String(candidate.version)
                }
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setCandidate(
                    value === "draft"
                      ? { kind: "draft" }
                      : { kind: "version", version: Number(value) },
                  );
                }}
                disabled={pending}
              />
              <NativeSelect
                label={t("model.label")}
                data={[
                  { value: "scripted", label: t("model.scripted") },
                  { value: "agent", label: t("model.agent") },
                ]}
                value={model}
                onChange={(event) =>
                  setModel(event.currentTarget.value as AgentTest.Model)
                }
                disabled={pending}
              />
            </Group>
            <Button
              type="button"
              size="xs"
              w="fit-content"
              loading={pending}
              disabled={pending || readOnly}
              onClick={() => void runCase()}
            >
              {t("run")}
            </Button>
            {run && <RunResults run={run} assertions={entry.assertions} />}
          </Stack>
        )}

        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

const caseMessages = (t: (key: string) => string) => ({
  nameRequired: t("issues.nameRequired"),
  taskRequired: t("issues.taskRequired"),
  assertionsInvalid: t("issues.assertionsInvalid"),
  conversationInvalid: t("issues.conversationInvalid"),
  scriptInvalid: t("issues.scriptInvalid"),
  datasetInvalid: t("issues.datasetInvalid"),
  approvalsInvalid: t("issues.approvalsInvalid"),
  trialsInvalid: t("issues.trialsInvalid"),
  passRateInvalid: t("issues.passRateInvalid"),
});

/** One generated draft. It can only be saved from the open editor, so the author sees all of it first. */
function DraftCard({
  agentID,
  generated,
  onSaved,
  onDiscard,
  context,
}: {
  agentID: string;
  generated: AgentTest.CaseInput;
  /** What the draft was made from, shown above it. */
  context?: React.ReactNode;
  onSaved: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("Agents.tests");
  const [draft, setDraft] = useState<CaseDraft>(() => draftFromCase(generated));
  const [reviewing, setReviewing] = useState(false);
  const [issues, setIssues] = useState<CaseDraftIssues>({});
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function save() {
    const found = toCaseInput(draft, caseMessages(t));
    if ("issues" in found) {
      setIssues(found.issues);
      return;
    }
    setIssues({});
    setPending(true);
    setError(undefined);
    try {
      await createAgentTestCase(agentID, found.input);
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
      setPending(false);
    }
  }

  return (
    <Card withBorder padding="sm" radius="sm">
      <Stack gap="sm">
        <Group gap="xs">
          <Badge variant="light" color="yellow">
            {t("generate.unsaved")}
          </Badge>
          <Text size="sm" fw={600}>
            {draft.name}
          </Text>
        </Group>
        {context}
        {reviewing ? (
          <CaseEditor
            draft={draft}
            issues={issues}
            disabled={pending}
            onChange={(next) => {
              setDraft(next);
              setIssues({});
            }}
          />
        ) : (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {draft.task}
          </Text>
        )}
        <Group gap="xs">
          {reviewing ? (
            <Button
              type="button"
              size="xs"
              loading={pending}
              disabled={pending}
              onClick={() => void save()}
            >
              {t("generate.save")}
            </Button>
          ) : (
            <Button type="button" size="xs" onClick={() => setReviewing(true)}>
              {t("generate.review")}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="subtle"
            color="red"
            disabled={pending}
            onClick={onDiscard}
          >
            {t("generate.discard")}
          </Button>
        </Group>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

/** Asks a model for draft cases. They stay on this screen until the author saves each one. */
function DraftCases({
  agentID,
  onSaved,
}: {
  agentID: string;
  onSaved: () => void;
}) {
  const t = useTranslations("Agents.tests.generate");
  const [count, setCount] = useState<number | string>(5);
  const [drafts, setDrafts] = useState<
    { key: number; input: AgentTest.CaseInput }[]
  >([]);
  const [documents, setDocuments] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function generate() {
    setPending(true);
    setError(undefined);
    try {
      const result = await client.agentTest.generate(agentID, {
        count: Number(count) || 5,
      });
      setDocuments(result.documents);
      setDrafts((current) => {
        const next = Math.max(0, ...current.map((draft) => draft.key + 1));
        return [
          ...current,
          ...result.drafts.map((input, index) => ({
            key: next + index,
            input,
          })),
        ];
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  const drop = (key: number) =>
    setDrafts((current) => current.filter((draft) => draft.key !== key));

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {t("description")}
      </Text>
      <Group align="flex-end" gap="xs">
        <NumberInput
          size="xs"
          w={120}
          label={t("count")}
          value={count}
          onChange={setCount}
          min={1}
          max={10}
          allowDecimal={false}
          allowNegative={false}
          clampBehavior="strict"
        />
        <Button
          type="button"
          size="xs"
          variant="default"
          loading={pending}
          disabled={pending}
          onClick={() => void generate()}
        >
          {t("action")}
        </Button>
      </Group>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {documents && documents.length > 0 && (
        <Text size="xs" c="dimmed">
          {t("documents", { names: documents.join(", ") })}
        </Text>
      )}
      {drafts.map((draft) => (
        <DraftCard
          key={draft.key}
          agentID={agentID}
          generated={draft.input}
          onSaved={() => {
            drop(draft.key);
            onSaved();
          }}
          onDiscard={() => drop(draft.key)}
        />
      ))}
    </Stack>
  );
}

/** Examples people chose to share from a rated answer. Each stays a draft until the builder saves it. */
function SharedExamples({
  agentID,
  onSaved,
}: {
  agentID: string;
  onSaved: () => void;
}) {
  const t = useTranslations("Agents.tests.shared");
  const load = useCallback(() => client.agentTest.examples(agentID), [agentID]);
  const examples = useResource(`agent.examples:${agentID}`, load);
  const [error, setError] = useState<string>();

  async function remove(id: string) {
    setError(undefined);
    try {
      await client.agentTest.removeExample(agentID, id);
      examples.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const shown =
    error ?? (examples.error ? errorMessage(examples.error) : undefined);
  if (!shown && !examples.data?.length) return null;
  return (
    <Stack gap="sm">
      <Text size="sm" fw={600}>
        {t("title")}
      </Text>
      {shown && (
        <Alert color="red" role="alert">
          {shown}
        </Alert>
      )}
      {examples.data?.map((example) => (
        <DraftCard
          key={example.id}
          agentID={agentID}
          generated={example.draft}
          onSaved={() => {
            void remove(example.id);
            onSaved();
          }}
          onDiscard={() => void remove(example.id)}
          context={
            <Stack gap={4}>
              <Badge
                variant="light"
                color={example.rating === "up" ? "green" : "red"}
              >
                {t(example.rating)}
              </Badge>
              <Text size="xs" style={{ whiteSpace: "pre-wrap" }}>
                {t("answer", { answer: example.answer })}
              </Text>
              {example.note && (
                <Text size="xs">{t("note", { note: example.note })}</Text>
              )}
            </Stack>
          }
        />
      ))}
    </Stack>
  );
}

/** Saved agent test cases: edit, run against draft or a version, results per assertion. */
export function AgentTestsPanel({
  agentID,
  readOnly = false,
  draftBlocker,
}: {
  agentID: string;
  readOnly?: boolean;
  /** Why the draft cannot be run right now, if it cannot. */
  draftBlocker?: () => string | undefined;
}) {
  const t = useTranslations("Agents.tests");
  const loadCases = useCallback(() => listAgentTestCases(agentID), [agentID]);
  const loadVersions = useCallback(
    () => fetchAgentVersions(agentID),
    [agentID],
  );
  const cases = useResource(`agent.tests:${agentID}`, loadCases);
  const versions = useResource(`agent:${agentID}:versions`, loadVersions);

  const [creating, setCreating] = useState(false);
  const [detailed, setDetailed] = useState(false);
  const [simple, setSimple] = useState<SimpleCase>(emptySimpleCase);
  const [draft, setDraft] = useState<CaseDraft>(emptyCaseDraft);
  const [issues, setIssues] = useState<CaseDraftIssues>({});
  const [createError, setCreateError] = useState<string>();
  const [pending, setPending] = useState(false);

  if (cases.data === undefined || versions.data === undefined) {
    return (
      <LoadState
        error={
          cases.error !== undefined
            ? errorMessage(cases.error)
            : versions.error !== undefined
              ? errorMessage(versions.error)
              : undefined
        }
        onRetry={() => {
          cases.reload();
          versions.reload();
        }}
      />
    );
  }

  const messages = caseMessages(t);

  async function create() {
    const found = detailed
      ? toCaseInput(draft, messages)
      : toCaseInput(simpleCaseDraft(simple), messages);
    if ("issues" in found) {
      setIssues(found.issues);
      return;
    }
    setIssues({});
    setPending(true);
    setCreateError(undefined);
    try {
      await createAgentTestCase(agentID, found.input);
      setDraft(emptyCaseDraft());
      setSimple(emptySimpleCase());
      setCreating(false);
      cases.reload();
    } catch (cause) {
      setCreateError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Stack gap="xl">
      <FormSection
        id="agent-tests"
        title={t("title")}
        description={t("description")}
      >
        <Stack gap="md">
          {cases.data.length === 0 && !creating && (
            <Text size="sm" c="dimmed">
              {t("empty")}
            </Text>
          )}
          {cases.data.map((entry) => (
            <CaseCard
              key={entry.id}
              agentID={agentID}
              entry={entry}
              versions={versions.data ?? []}
              readOnly={readOnly}
              draftBlocker={draftBlocker}
              onChanged={() => cases.reload()}
            />
          ))}
          {!readOnly && creating && (
            <Card withBorder padding="sm" radius="sm">
              <Stack gap="sm">
                <Text size="sm" fw={600}>
                  {t("newTitle")}
                </Text>
                {detailed ? (
                  <CaseEditor
                    draft={draft}
                    issues={issues}
                    disabled={pending}
                    onChange={(next) => {
                      setDraft(next);
                      setIssues({});
                    }}
                  />
                ) : (
                  <SimpleCaseEditor
                    value={simple}
                    issues={issues}
                    disabled={pending}
                    onChange={(next) => {
                      setSimple(next);
                      setIssues({});
                    }}
                  />
                )}
                <Switch
                  label={t("simple.detailed")}
                  checked={detailed}
                  onChange={(event) => {
                    const next = event.currentTarget.checked;
                    // What was typed in the short form carries over; the full form cannot be folded back.
                    if (next && simple.question.trim())
                      setDraft(simpleCaseDraft(simple));
                    setDetailed(next);
                    setIssues({});
                  }}
                />
                <Group gap="xs">
                  <Button
                    type="button"
                    size="xs"
                    loading={pending}
                    disabled={pending}
                    onClick={() => void create()}
                  >
                    {t("create")}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    disabled={pending}
                    onClick={() => {
                      setCreating(false);
                      setDraft(emptyCaseDraft());
                      setSimple(emptySimpleCase());
                      setDetailed(false);
                      setIssues({});
                      setCreateError(undefined);
                    }}
                  >
                    {t("cancelEdit")}
                  </Button>
                </Group>
                {createError && (
                  <Alert color="red" role="alert">
                    {createError}
                  </Alert>
                )}
              </Stack>
            </Card>
          )}
          {!readOnly && !creating && (
            <Button
              type="button"
              size="xs"
              w="fit-content"
              variant="default"
              onClick={() => setCreating(true)}
            >
              {t("add")}
            </Button>
          )}
          {!readOnly && (
            <SharedExamples agentID={agentID} onSaved={() => cases.reload()} />
          )}
          {!readOnly && (
            <DraftCases agentID={agentID} onSaved={() => cases.reload()} />
          )}
        </Stack>
      </FormSection>
    </Stack>
  );
}
