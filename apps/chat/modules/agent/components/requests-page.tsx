"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { JobRequest } from "@xone/contracts/job-request";
import type { Promotion } from "@xone/contracts/promotion";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

const EMPTY = {
  name: "",
  purpose: "",
  inScope: "",
  outOfScope: "",
  systems: "",
  limits: "",
  contactID: "",
  measures: "",
};

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

type Mine = {
  hiring: JobRequest.Info[];
  sharing: Promotion.Info[];
};

/** Asking for a new agent, and where this person's own requests stand. */
export function RequestsPage() {
  const t = useTranslations("Requests");
  const [mine, setMine] = useState<Mine>();
  const [people, setPeople] = useState<{ value: string; label: string }[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        client.auth.me(),
        client.jobRequest.list(),
        client.promotion.list(),
      ]).then(
        ([me, hiring, sharing]) =>
          setMine({
            hiring: hiring.filter((entry) => entry.requesterID === me.id),
            sharing: sharing.filter((entry) => entry.creatorID === me.id),
          }),
        () => setFailed(true),
      ),
    [],
  );

  useEffect(() => {
    void load();
    void client.agent.recordPeople().then(
      (list) =>
        setPeople(
          list.map((person) => ({ value: person.id, label: person.name })),
        ),
      () => setFailed(true),
    );
  }, [load]);

  return (
    <Stack p="lg" gap="md" maw={720} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href="/">{t("back")}</Anchor>
      </Group>
      {failed ? <Alert color="red">{t("failed")}</Alert> : null}
      <RequestForm people={people} onSent={load} />
      <Title order={2}>{t("mine")}</Title>
      {mine && mine.hiring.length + mine.sharing.length === 0 ? (
        <Text c="dimmed">{t("none")}</Text>
      ) : null}
      {mine?.hiring.map((entry) => (
        <Card key={entry.id} withBorder padding="sm">
          <Text fw={600}>{entry.description.name}</Text>
          <Text size="sm">{t(`states.${entry.state}`)}</Text>
          {entry.note ? (
            <Text size="sm">{t("reason", { reason: entry.note })}</Text>
          ) : null}
        </Card>
      ))}
      {mine?.sharing.map((entry) => (
        <Card key={entry.id} withBorder padding="sm">
          <Stack gap={4}>
            <Text fw={600}>{t("shareOf", { name: entry.name })}</Text>
            <Text size="sm">{t(`states.${entry.state}`)}</Text>
            {entry.note ? (
              <Text size="sm">{t("reason", { reason: entry.note })}</Text>
            ) : null}
            {entry.contributions.map((change) => (
              <Text key={change.at} size="sm" c="dimmed">
                {t("changed", {
                  name: change.name,
                  fields: change.fields
                    .map((field) =>
                      t.has(`fields.${field}`) ? t(`fields.${field}`) : field,
                    )
                    .join(", "),
                })}
              </Text>
            ))}
            {entry.contributions.some((change) =>
              change.fields.includes("prompt"),
            ) ? (
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {entry.candidate.spec.prompt}
              </Text>
            ) : null}
            {entry.state === "changes" ? (
              <Anchor
                size="sm"
                href={`/agents/${encodeURIComponent(entry.agentID)}/share`}
              >
                {t("answerChanges")}
              </Anchor>
            ) : null}
            {entry.state === "pending" || entry.state === "changes" ? (
              <Button
                variant="default"
                size="xs"
                w="fit-content"
                onClick={() =>
                  void client.promotion
                    .withdraw(entry.id)
                    .then(load, () => setFailed(true))
                }
              >
                {t("withdraw")}
              </Button>
            ) : null}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

function RequestForm({
  people,
  onSent,
}: {
  people: { value: string; label: string }[];
  onSent: () => unknown;
}) {
  const t = useTranslations("Requests");
  const [draft, setDraft] = useState(EMPTY);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const parsed = JobRequest.Description.safeParse({
    ...draft,
    inScope: lines(draft.inScope),
    outOfScope: lines(draft.outOfScope),
    systems: lines(draft.systems),
    measures: lines(draft.measures),
  });

  const field = (key: keyof typeof EMPTY) => ({
    label: t(`form.${key}`),
    value: draft[key],
    required: true,
    onChange: (event: { currentTarget: { value: string } }) => {
      const { value } = event.currentTarget;
      setSent(false);
      setDraft((current) => ({ ...current, [key]: value }));
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!parsed.success || pending) return;
        setPending(true);
        setError(null);
        void client.jobRequest
          .create(parsed.data)
          .then(() => {
            setDraft(EMPTY);
            setSent(true);
            onSent();
          })
          .catch((cause: unknown) =>
            setError(errorMessage(cause) || t("sendFailed")),
          )
          .finally(() => setPending(false));
      }}
    >
      <Stack gap="xs">
        <Title order={2}>{t("new")}</Title>
        <TextInput {...field("name")} />
        <Textarea {...field("purpose")} autosize minRows={2} />
        <Textarea
          {...field("inScope")}
          description={t("onePerLine")}
          autosize
          minRows={2}
        />
        <Textarea
          {...field("outOfScope")}
          description={t("onePerLine")}
          autosize
          minRows={2}
        />
        <Textarea
          {...field("systems")}
          description={t("onePerLine")}
          autosize
          minRows={2}
        />
        <Textarea {...field("limits")} autosize minRows={2} />
        <Select
          label={t("form.contactID")}
          data={people}
          value={draft.contactID || null}
          onChange={(value) =>
            setDraft((current) => ({ ...current, contactID: value ?? "" }))
          }
          searchable
          required
        />
        <Textarea
          {...field("measures")}
          description={t("measureCount")}
          autosize
          minRows={3}
        />
        {error ? <Alert color="red">{error}</Alert> : null}
        {sent ? (
          <Alert color="teal" role="status">
            {t("sent")}
          </Alert>
        ) : null}
        <Button
          type="submit"
          w="fit-content"
          loading={pending}
          disabled={!parsed.success}
        >
          {t("send")}
        </Button>
      </Stack>
    </form>
  );
}
