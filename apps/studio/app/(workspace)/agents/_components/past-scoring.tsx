"use client";

import {
  Alert,
  Button,
  Group,
  List,
  NativeSelect,
  NumberInput,
  Stack,
  Text,
} from "@mantine/core";
import { Score } from "@xone/contracts/score";
import type { Scoring } from "@xone/contracts/scoring";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { invalidate } from "@/app/_lib/use-request";
import { formatScore } from "../_lib/scores";

/** Runs one configured scorer over the runs chosen in the list, within a cost limit. */
export function PastScoring({
  agentID,
  scorers,
  runIDs,
  taskOf,
}: {
  agentID: string;
  scorers: readonly Scoring.Scorer[];
  runIDs: string[];
  taskOf: (runID: string) => string;
}) {
  const t = useTranslations("Agents.runs.scoring");
  const [chosen, setChosen] = useState<string>();
  const [maxCost, setMaxCost] = useState<number | string>(0.1);
  const [result, setResult] = useState<Score.RunsResult>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const scorer = scorers.find((entry) => entry.id === chosen) ?? scorers[0];

  async function score() {
    if (!scorer) return;
    setPending(true);
    setError(undefined);
    setResult(undefined);
    try {
      setResult(
        await client.agent.scoreRuns(agentID, {
          scorerID: scorer.id,
          runIDs,
          maxCost: Number(maxCost) || 0,
        }),
      );
      invalidate(`agent:${agentID}:scores`);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  if (!scorer)
    return (
      <Text size="sm" c="dimmed">
        {t("noScorers")}
      </Text>
    );

  return (
    <Stack gap="sm">
      <Group align="flex-end" gap="xs">
        <NativeSelect
          size="xs"
          label={t("scorer")}
          data={scorers.map((entry) => entry.id)}
          value={scorer.id}
          onChange={(event) => setChosen(event.currentTarget.value)}
          disabled={pending}
        />
        {scorer.check.type === "judge" && (
          <NumberInput
            size="xs"
            w={160}
            label={t("maxCost")}
            value={maxCost}
            onChange={setMaxCost}
            min={0}
            max={100}
            step={0.1}
            allowNegative={false}
            disabled={pending}
          />
        )}
        <Button
          type="button"
          size="xs"
          loading={pending}
          disabled={pending || runIDs.length === 0}
          onClick={() => void score()}
        >
          {t("action", { count: runIDs.length })}
        </Button>
      </Group>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {result && (
        <Stack gap={4} role="status">
          <Text size="sm">{t("spent", { value: result.cost.toFixed(4) })}</Text>
          <List size="sm">
            {result.results.map((entry) => (
              <List.Item key={entry.runID}>
                {t("result", {
                  task: taskOf(entry.runID),
                  status: t(`statuses.${entry.status}`),
                })}
                {entry.score ? ` (${formatScore(entry.score.value)})` : ""}
              </List.Item>
            ))}
          </List>
        </Stack>
      )}
    </Stack>
  );
}
