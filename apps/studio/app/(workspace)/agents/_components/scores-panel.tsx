"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  Progress,
  Stack,
  Text,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Evaluation } from "@xone/contracts/evaluation";
import { Score } from "@xone/contracts/score";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { fetchAgentVersions } from "../_lib/history";
import {
  assertionForScore,
  buildAgreement,
  buildTrends,
  formatScore,
  recentScores,
  testCaseInputForRun,
} from "../_lib/scores";

type ActionState = {
  scoreID: string;
  kind: "pending" | "added" | "failed";
  message?: string;
};

/** Score trends per scorer across published agent versions, with a copy-to-test-case action on failing scores. */
export function ScoresPanel({
  agentID,
  spec,
  readOnly = false,
}: {
  agentID: string;
  spec: AgentSpec.Info;
  readOnly?: boolean;
}) {
  const t = useTranslations("Agents.scores");
  const loadScores = useCallback(() => client.agent.scores(agentID), [agentID]);
  const loadVersions = useCallback(
    () => fetchAgentVersions(agentID),
    [agentID],
  );
  const loadEvaluations = useCallback(
    () => client.agent.evaluations(agentID),
    [agentID],
  );
  const scores = useResource(`agent:${agentID}:scores`, loadScores);
  const evaluations = useResource(
    `agent:${agentID}:evaluations`,
    loadEvaluations,
  );
  const versions = useResource(`agent.versions:${agentID}`, loadVersions);
  const loadLabels = useCallback(
    () => client.agent.scoreLabels(agentID),
    [agentID],
  );
  const labels = useResource(`agent:${agentID}:score-labels`, loadLabels);
  const userID = useOptionalAuth()?.user.id;
  const [labelling, setLabelling] = useState<string>();
  const [labelError, setLabelError] = useState<string>();
  const [action, setAction] = useState<ActionState>();

  if (scores.data === undefined || versions.data === undefined) {
    return (
      <LoadState
        error={
          scores.error !== undefined
            ? errorMessage(scores.error)
            : versions.error !== undefined
              ? errorMessage(versions.error)
              : undefined
        }
        onRetry={() => {
          scores.reload();
          versions.reload();
        }}
      />
    );
  }

  const trends = buildTrends(scores.data, versions.data);
  const recent = recentScores(scores.data);
  const scorerName = (scorerID: string) =>
    scorerID === Score.FEEDBACK_SCORER_ID ? t("userFeedback") : scorerID;

  const agreement = buildAgreement(scores.data, labels.data ?? []);
  const ownLabel = (scoreID: string) =>
    labels.data?.find(
      (label) => label.scoreID === scoreID && label.userID === userID,
    )?.verdict;

  async function labelScore(score: Score.Info, verdict: Score.Verdict) {
    setLabelling(score.id);
    setLabelError(undefined);
    try {
      await client.run.labelScore(score.runID, score.id, { verdict });
      labels.reload();
    } catch (cause) {
      setLabelError(errorMessage(cause));
    } finally {
      setLabelling(undefined);
    }
  }

  async function addTestCase(
    score: Score.Info,
    assertion: NonNullable<ReturnType<typeof assertionForScore>>,
  ) {
    if (action?.scoreID === score.id && action.kind === "pending") return;
    setAction({ scoreID: score.id, kind: "pending" });
    try {
      const run = await client.run.get(score.runID);
      await client.agentTest.create(
        agentID,
        testCaseInputForRun(run, assertion),
      );
      setAction({ scoreID: score.id, kind: "added" });
    } catch (cause) {
      setAction({
        scoreID: score.id,
        kind: "failed",
        message: errorMessage(cause),
      });
    }
  }

  return (
    <Stack gap="xl">
      {action?.kind === "failed" && (
        <Alert color="red" role="alert">
          {action.message}
        </Alert>
      )}
      {trends.length === 0 ? (
        <FormSection
          id="scores-empty"
          title={t("title")}
          description={t("description")}
        >
          <Text size="sm" c="dimmed">
            {t("empty")}
          </Text>
        </FormSection>
      ) : (
        trends.map((trend) => (
          <FormSection
            key={trend.scorerID}
            id={`scores-${trend.scorerID}`}
            title={scorerName(trend.scorerID)}
            description={t("trendDescription")}
          >
            <Stack gap="xs">
              {trend.points.map((point) => (
                <Stack key={point.version} gap={4}>
                  <Group justify="space-between" gap="xs" wrap="wrap">
                    <Text size="sm" fw={500}>
                      {point.label}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {t("pointSummary", {
                        value: formatScore(point.average),
                        count: point.count,
                      })}
                    </Text>
                  </Group>
                  <Progress
                    value={point.average * 100}
                    aria-label={t("averageLabel", {
                      version: point.label,
                      value: formatScore(point.average),
                    })}
                    color={point.average >= 0.5 ? "green" : "red"}
                  />
                </Stack>
              ))}
            </Stack>
          </FormSection>
        ))
      )}
      {(labelError !== undefined || labels.error !== undefined) && (
        <Alert color="red" role="alert">
          {labelError ?? errorMessage(labels.error)}
        </Alert>
      )}
      {agreement.length > 0 && (
        <FormSection
          id="scores-agreement"
          title={t("agreementTitle")}
          description={t("agreementDescription")}
        >
          <Stack gap="md">
            {agreement.map((row) => (
              <Stack key={row.scorerID} gap={2}>
                <Text size="sm" fw={500}>
                  {t("agreementSummary", {
                    scorer: row.scorerID,
                    percent: Math.round((row.agreed / row.labelled) * 100),
                    agreed: row.agreed,
                    labelled: row.labelled,
                  })}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("agreementMisses", {
                    falsePass: row.falsePass,
                    falseFail: row.falseFail,
                  })}
                </Text>
              </Stack>
            ))}
          </Stack>
        </FormSection>
      )}
      {evaluations.error !== undefined && (
        <Alert color="red" role="alert">
          {errorMessage(evaluations.error)}
        </Alert>
      )}
      {!!evaluations.data?.length && (
        <FormSection
          id="scores-sampled"
          title={t("sampledTitle")}
          description={t("sampledDescription")}
        >
          <Stack gap="md">
            {evaluations.data.map((row) => (
              <Stack
                key={`${row.release.version}:${row.policyID}:${row.rubricRevision}`}
                gap={2}
              >
                <Text size="sm" fw={500}>
                  {t("sampledRelease", {
                    version: row.release.version,
                    policy: row.policyID,
                    revision: row.rubricRevision.slice(0, 8),
                  })}
                </Text>
                <Text size="sm">
                  {t("sampledCounts", {
                    eligible: row.eligible,
                    selected: row.selected,
                    scored: row.scored,
                    failed: row.failed,
                    unavailable: row.unavailable,
                    pending: row.pending,
                  })}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("sampledCoverage", {
                    coverage: `${Math.round(row.coverage * 100)}%`,
                  })}
                </Text>
                {Object.entries(row.reasons).map(([reason, count]) => (
                  <Text key={reason} size="xs" c="dimmed">
                    {t("sampledReason", {
                      reason: t(
                        `sampledReasons.${reason as Evaluation.Unavailable}`,
                      ),
                      count,
                    })}
                  </Text>
                ))}
              </Stack>
            ))}
          </Stack>
        </FormSection>
      )}
      {recent.length > 0 && (
        <FormSection
          id="scores-recent"
          title={t("recentTitle")}
          description={t("recentDescription")}
        >
          <Stack gap="md">
            {recent.map((score) => {
              const assertion = assertionForScore(score, spec.scoring.scorers);
              const scoreState =
                action?.scoreID === score.id ? action : undefined;
              return (
                <Stack key={score.id} gap={4}>
                  <Group
                    justify="space-between"
                    align="center"
                    gap="sm"
                    wrap="wrap"
                  >
                    <Stack gap={2}>
                      <Text size="sm" fw={500}>
                        {scorerName(score.scorerID)} · v{score.agentVersion} ·{" "}
                        {formatScore(score.value)}
                      </Text>
                      {score.reason && (
                        <Text size="xs" c="dimmed">
                          {score.reason}
                        </Text>
                      )}
                    </Stack>
                    {assertion && !readOnly && (
                      <Button
                        size="xs"
                        variant="light"
                        loading={scoreState?.kind === "pending"}
                        onClick={() => void addTestCase(score, assertion)}
                      >
                        {scoreState?.kind === "added"
                          ? t("added")
                          : t("addTestCase")}
                      </Button>
                    )}
                  </Group>
                  {score.source === "scorer" && (
                    <Group gap="xs" wrap="wrap">
                      <Anchor
                        component={Link}
                        href={`/audit/runs?run=${encodeURIComponent(score.runID)}`}
                        size="xs"
                      >
                        {t("viewRun")}
                      </Anchor>
                      {(["pass", "fail"] as const).map((verdict) => (
                        <Button
                          key={verdict}
                          size="compact-xs"
                          variant={
                            ownLabel(score.id) === verdict
                              ? "filled"
                              : "default"
                          }
                          aria-pressed={ownLabel(score.id) === verdict}
                          disabled={labelling === score.id}
                          onClick={() => void labelScore(score, verdict)}
                        >
                          {t(`labels.${verdict}`)}
                        </Button>
                      ))}
                    </Group>
                  )}
                  {scoreState?.kind === "added" && (
                    <Text size="xs" c="green" role="status">
                      {t("addedHint")}
                    </Text>
                  )}
                </Stack>
              );
            })}
          </Stack>
        </FormSection>
      )}
    </Stack>
  );
}
