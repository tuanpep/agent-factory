"use client";

import {
  Alert,
  Button,
  Group,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import type { PersonalAgent } from "@xone/contracts/personal-agent";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";

/** Sunday first, as the server numbers them; 4 January 1970 was a Sunday. */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

const inputOf = (schedule: PersonalAgent.Schedule, enabled: boolean) => ({
  frequency: schedule.frequency,
  time: schedule.time,
  ...(schedule.weekday === undefined ? {} : { weekday: schedule.weekday }),
  timeZone: schedule.timeZone,
  task: schedule.task,
  enabled,
});

/** The daily and weekly runs of one's own agent. Their results and questions arrive in the Inbox. */
export function AgentSchedules({ agentID }: { agentID: string }) {
  const t = useTranslations("Schedules");
  const format = useFormatter();
  const [schedules, setSchedules] = useState<PersonalAgent.Schedule[]>([]);
  const [frequency, setFrequency] = useState<PersonalAgent.Frequency>("daily");
  const [time, setTime] = useState("09:00");
  const [weekday, setWeekday] = useState(1);
  const [timeZone, setTimeZone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const [task, setTask] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    client.personalAgent
      .schedules(agentID)
      .then((found) => current && setSchedules(found))
      .catch((cause: unknown) => current && setError(errorMessage(cause)));
    return () => {
      current = false;
    };
  }, [agentID]);

  async function change(work: () => Promise<unknown>) {
    setPending(true);
    setError(null);
    await work()
      .then(async () =>
        setSchedules(await client.personalAgent.schedules(agentID)),
      )
      .catch((cause: unknown) => setError(errorMessage(cause)));
    setPending(false);
  }

  const dayName = (day: number) =>
    format.dateTime(new Date(Date.UTC(1970, 0, 4 + day)), {
      weekday: "long",
      timeZone: "UTC",
    });
  const zones = [
    ...new Set([...Intl.supportedValuesOf("timeZone"), "UTC", timeZone]),
  ];

  return (
    <Stack gap="sm">
      <Title order={2}>{t("title")}</Title>
      {error ? <Alert color="red">{error}</Alert> : null}
      {schedules.map((schedule) => (
        <Stack key={schedule.id} gap={4}>
          <Text size="sm" fw={600}>
            {schedule.frequency === "daily"
              ? t("everyDay", { time: schedule.time, zone: schedule.timeZone })
              : t("everyWeek", {
                  day: dayName(schedule.weekday ?? 0),
                  time: schedule.time,
                  zone: schedule.timeZone,
                })}
          </Text>
          <Text size="sm">{schedule.task}</Text>
          <Text size="sm" c="dimmed">
            {schedule.nextRunAt
              ? t("next", {
                  date: format.dateTime(new Date(schedule.nextRunAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })
              : t("paused")}
          </Text>
          <Group gap="xs">
            <Button
              size="xs"
              variant="default"
              disabled={pending}
              onClick={() =>
                void change(() =>
                  client.personalAgent.updateSchedule(
                    agentID,
                    schedule.id,
                    inputOf(schedule, !schedule.enabled),
                  ),
                )
              }
            >
              {schedule.enabled ? t("pause") : t("resume")}
            </Button>
            <Button
              size="xs"
              variant="subtle"
              color="red"
              disabled={pending}
              onClick={() =>
                void change(() =>
                  client.personalAgent.removeSchedule(agentID, schedule.id),
                )
              }
            >
              {t("remove")}
            </Button>
          </Group>
        </Stack>
      ))}
      <Stack
        component="form"
        gap="xs"
        onSubmit={(event) => {
          event.preventDefault();
          void change(async () => {
            await client.personalAgent.createSchedule(agentID, {
              frequency,
              time,
              ...(frequency === "weekly" ? { weekday } : {}),
              timeZone,
              task: task.trim(),
              enabled: true,
            });
            setTask("");
          });
        }}
      >
        <Group grow align="flex-end">
          <Select
            label={t("frequency")}
            allowDeselect={false}
            data={[
              { value: "daily", label: t("daily") },
              { value: "weekly", label: t("weekly") },
            ]}
            value={frequency}
            onChange={(value) => setFrequency(value as PersonalAgent.Frequency)}
          />
          {frequency === "weekly" ? (
            <Select
              label={t("weekday")}
              allowDeselect={false}
              data={WEEKDAYS.map((day) => ({
                value: String(day),
                label: dayName(day),
              }))}
              value={String(weekday)}
              onChange={(value) => setWeekday(Number(value))}
            />
          ) : null}
          <TextInput
            label={t("time")}
            type="time"
            required
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </Group>
        <Select
          label={t("timeZone")}
          searchable
          allowDeselect={false}
          data={zones}
          value={timeZone}
          onChange={(value) => value && setTimeZone(value)}
        />
        <Textarea
          label={t("task")}
          autosize
          minRows={2}
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
        <Group>
          <Button
            type="submit"
            variant="default"
            disabled={!task.trim() || !time}
            loading={pending}
          >
            {t("add")}
          </Button>
        </Group>
      </Stack>
    </Stack>
  );
}
