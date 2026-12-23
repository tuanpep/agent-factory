"use client";

import { Alert, Button, Group, Stack, Text, Textarea } from "@mantine/core";
import type { Run } from "@xone/contracts/run";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { RunOutcome } from "@/app/_components/run-outcome";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useRunEvents } from "@/app/_lib/use-run-events";
import classes from "./agent-editor.module.css";

/** Starts a test run against the saved draft without changing production. */
export function AgentTestPanel({
  agentID,
  side = false,
  blocker,
}: {
  agentID: string;
  side?: boolean;
  /** Why the draft cannot be tested right now, if it cannot. */
  blocker?: () => string | undefined;
}) {
  const t = useTranslations("Agents.test");
  const [task, setTask] = useState("");
  const [run, setRun] = useState<Run.Info>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function start() {
    const blocked = blocker?.();
    setError(blocked);
    if (blocked) {
      setRun(undefined);
      return;
    }
    setPending(true);
    try {
      // The run create route accepts the draft selector; the Studio sends it as written.
      const input = { task: task.trim(), agentID, draft: true };
      setRun(await client.run.create(input));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <FormSection
      id="test"
      title={t("title")}
      description={t("description")}
      surface={!side}
    >
      <Stack gap="sm" className={side ? classes["test-body"] : undefined}>
        {error && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{error}</Text>
          </Alert>
        )}
        {run && <TestOutcome key={run.id} run={run} />}
        <Stack gap="sm" className={classes.composer}>
          <Textarea
            label={t("task")}
            placeholder={t("taskPlaceholder")}
            value={task}
            onChange={(event) => setTask(event.currentTarget.value)}
            autosize
            minRows={3}
            maxLength={2000}
            disabled={pending}
          />
          <Group gap="sm">
            <Button
              type="button"
              variant="filled"
              loading={pending}
              disabled={pending || task.trim().length === 0}
              onClick={() => void start()}
            >
              {t("run")}
            </Button>
          </Group>
        </Stack>
      </Stack>
    </FormSection>
  );
}

function TestOutcome({ run }: { run: Run.Info }) {
  const t = useTranslations("Agents.test");
  const { events, error, reconnecting, retry } = useRunEvents(
    run.id,
    run.status === "running",
  );
  return (
    <>
      {error !== undefined && (
        <Alert color="red" title={t("failed")} role="alert">
          <Text size="sm">{error}</Text>
          <Button variant="subtle" size="compact-xs" onClick={retry}>
            {t("retry")}
          </Button>
        </Alert>
      )}
      <RunOutcome run={run} events={events} reconnecting={reconnecting} />
    </>
  );
}
