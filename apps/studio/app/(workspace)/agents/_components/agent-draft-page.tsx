"use client";

import {
  Alert,
  Anchor,
  Button,
  Checkbox,
  Group,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import type { AgentSuggestion } from "@xone/contracts/agent-suggestion";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { AuthorOnly } from "@/app/_components/auth/admin-only";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useResource } from "@/app/_lib/use-request";
import {
  draftCases,
  draftInput,
  reviewOf,
  type Review,
} from "../_lib/agent-suggestion";
import { assertionSummary } from "../_lib/agent-tests";

const loadProviders = () => client.provider.list();

/** Draft an agent from a description: admins and workspace builders only. */
export function AgentDraftPage() {
  return (
    <AuthorOnly>
      <DraftContent />
    </AuthorOnly>
  );
}

function DraftContent() {
  const t = useTranslations("Agents.suggest");
  const providers = useResource("provider.list", loadProviders);
  const [description, setDescription] = useState("");
  const [chosen, setChosen] = useState<string>();
  const [result, setResult] = useState<{
    suggestion: AgentSuggestion.Info;
    provider: string;
    attempt: number;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!providers.data)
    return (
      <LoadState
        error={providers.error ? errorMessage(providers.error) : undefined}
        onRetry={providers.reload}
      />
    );
  const provider = chosen ?? providers.data[0]?.id;

  async function suggest() {
    if (!provider) return;
    setBusy(true);
    setError(undefined);
    try {
      const suggestion = await client.agent.suggest({ description, provider });
      setResult((previous) => ({
        suggestion,
        provider,
        attempt: (previous?.attempt ?? 0) + 1,
      }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer variant="agent">
      <Stack gap="lg">
        <Stack gap="xs">
          <PageHeader title={t("title")} />
          <Text c="dimmed">{t("intro")}</Text>
        </Stack>
        {providers.data.length === 0 && (
          <Alert color="yellow">{t("noProvider")}</Alert>
        )}
        <Textarea
          label={t("description")}
          placeholder={t("placeholder")}
          autosize
          minRows={3}
          maxLength={4000}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
        <Select
          label={t("provider")}
          data={providers.data.map((entry) => ({
            value: entry.id,
            label: entry.name,
          }))}
          value={provider ?? null}
          onChange={(value) => setChosen(value ?? undefined)}
          allowDeselect={false}
        />
        <Group>
          <Button
            type="button"
            loading={busy}
            disabled={!provider || !description.trim()}
            onClick={suggest}
          >
            {result ? t("again") : t("suggest")}
          </Button>
        </Group>
        {error && (
          <Alert color="red" title={t("failed")}>
            {error}
          </Alert>
        )}
        {result && (
          <ReviewForm
            key={result.attempt}
            suggestion={result.suggestion}
            provider={result.provider}
          />
        )}
      </Stack>
    </PageContainer>
  );
}

function toggled<T>(set: ReadonlySet<T>, value: T, on: boolean) {
  const next = new Set(set);
  if (on) next.add(value);
  else next.delete(value);
  return next;
}

function ReviewForm({
  suggestion,
  provider,
}: {
  suggestion: AgentSuggestion.Info;
  provider: string;
}) {
  const t = useTranslations("Agents.suggest");
  // Saved cases stay install-admin only, also for workspace builders.
  const user = useOptionalAuth()?.user;
  const savesCases = !user || isAdmin(user);
  const router = useRouter();
  const [review, setReview] = useState<Review>(() => reviewOf(suggestion));
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string>();
  const [error, setError] = useState<string>();
  const patch = (next: Partial<Review>) =>
    setReview((previous) => ({ ...previous, ...next }));

  async function create() {
    setBusy(true);
    setError(undefined);
    try {
      const agent = await client.agent.createDraft(
        draftInput(suggestion, review, provider),
      );
      invalidate("agent");
      setCreated(agent.id);
      // The agent exists from here on, so a refused case is reported and never creates a second agent.
      for (const entry of savesCases ? draftCases(suggestion, review) : [])
        await client.agentTest.create(agent.id, entry);
      router.push(`/agents/${agent.id}`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="lg" component="section" aria-label={t("review")}>
      <Title order={2} size="h4">
        {t("review")}
      </Title>
      <TextInput
        label={t("name")}
        value={review.name}
        onChange={(event) => patch({ name: event.currentTarget.value })}
      />
      <TextInput
        label={t("summary")}
        value={review.description}
        onChange={(event) => patch({ description: event.currentTarget.value })}
      />
      <Textarea
        label={t("instructions")}
        autosize
        minRows={6}
        maxRows={20}
        value={review.prompt}
        onChange={(event) => patch({ prompt: event.currentTarget.value })}
      />
      <Stack gap="xs">
        <Text fw={600}>{t("tools")}</Text>
        {suggestion.tools.length === 0 && <Text c="dimmed">{t("none")}</Text>}
        {suggestion.tools.flatMap((box) =>
          box.operations.map((entry) => (
            <Group key={entry.tool} gap="sm" wrap="nowrap" align="flex-start">
              <Checkbox
                label={`${box.name}: ${entry.operation}`}
                description={entry.description}
                checked={review.tools.has(entry.tool)}
                onChange={(event) =>
                  patch({
                    tools: toggled(
                      review.tools,
                      entry.tool,
                      event.currentTarget.checked,
                    ),
                  })
                }
              />
              <StatusBadge kind="risk" value={entry.risk} />
            </Group>
          )),
        )}
      </Stack>
      <Stack gap="xs">
        <Text fw={600}>{t("knowledge")}</Text>
        {suggestion.knowledgeBases.length === 0 && (
          <Text c="dimmed">{t("none")}</Text>
        )}
        {suggestion.knowledgeBases.map((base) => (
          <Checkbox
            key={base.id}
            label={base.name}
            description={base.description}
            checked={review.knowledgeBases.has(base.id)}
            onChange={(event) =>
              patch({
                knowledgeBases: toggled(
                  review.knowledgeBases,
                  base.id,
                  event.currentTarget.checked,
                ),
              })
            }
          />
        ))}
      </Stack>
      {savesCases && (
        <Stack gap="xs">
          <Text fw={600}>{t("cases")}</Text>
          {suggestion.cases.length === 0 && <Text c="dimmed">{t("none")}</Text>}
          {suggestion.cases.map((entry, index) => (
            <Checkbox
              key={index}
              label={entry.name}
              description={
                <>
                  <Text span inherit display="block">
                    {entry.task}
                  </Text>
                  {entry.assertions.map((assertion, position) => (
                    <Text key={position} span inherit display="block">
                      {assertion.type === "judge"
                        ? t("rubric", { text: assertion.rubric })
                        : assertionSummary(assertion)}
                    </Text>
                  ))}
                </>
              }
              checked={review.cases.has(index)}
              onChange={(event) =>
                patch({
                  cases: toggled(
                    review.cases,
                    index,
                    event.currentTarget.checked,
                  ),
                })
              }
            />
          ))}
        </Stack>
      )}
      {error && (
        <Alert
          color="red"
          title={created ? t("casesFailed") : t("createFailed")}
        >
          {error}
        </Alert>
      )}
      <Text size="sm" c="dimmed">
        {t("unpublished")}
      </Text>
      <Group>
        {created && !busy ? (
          <Anchor component={Link} href={`/agents/${created}`}>
            {t("openDraft")}
          </Anchor>
        ) : (
          <Button
            type="button"
            loading={busy}
            disabled={!review.name.trim()}
            onClick={create}
          >
            {t("create")}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
