"use client";

import {
  Alert,
  Button,
  Group,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import type { AgentRecord } from "@xone/contracts/agent-record";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { errorMessage, statusOf } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";

export function AgentRecordPanel({ agentID }: { agentID: string }) {
  const t = useTranslations("Agents");
  const { user } = useAuth();
  const [record, setRecord] = useState<AgentRecord.Info>();
  const [people, setPeople] = useState<AgentRecord.Person[]>([]);
  const [ownerID, setOwnerID] = useState<string | null>(null);
  const [backupOwnerID, setBackupOwnerID] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [listed, setListed] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const apply = (next: AgentRecord.Info, listed: AgentRecord.Person[]) => {
    setRecord(next);
    setPeople(listed);
    setOwnerID(next.ownerID);
    setBackupOwnerID(next.backupOwnerID);
    setPurpose(next.purpose);
    setListed(next.listed);
  };

  const load = async () => {
    const [next, listed] = await Promise.all([
      client.agent.record(agentID),
      client.agent.recordPeople(),
    ]);
    apply(next, listed);
  };

  useEffect(() => {
    void Promise.all([
      client.agent.record(agentID),
      client.agent.recordPeople(),
    ]).then(
      ([next, listed]) => apply(next, listed),
      (cause: unknown) => {
        if (statusOf(cause) !== 403 && statusOf(cause) !== 404)
          setError(errorMessage(cause));
      },
    );
  }, [agentID]);

  if (!record) return error ? <Alert color="red">{error}</Alert> : null;

  const canEdit = isAdmin(user) || user.id === record.ownerID;
  const options = people.map((person) => ({
    value: person.id,
    label: person.name,
  }));

  async function save() {
    if (!record) return;
    setPending(true);
    setError(undefined);
    try {
      const saved = await client.agent.updateRecord(agentID, {
        expectedRevision: record.revision,
        ...(ownerID ? { ownerID } : {}),
        backupOwnerID,
        purpose,
        listed,
      });
      setRecord(saved);
    } catch (cause) {
      setError(errorMessage(cause));
      if (statusOf(cause) === 409) await load().catch(() => undefined);
    } finally {
      setPending(false);
    }
  }

  async function confirm() {
    if (!record) return;
    setPending(true);
    setError(undefined);
    try {
      const saved = await client.agent.confirmRecord(agentID, {
        expectedRevision: record.revision,
        ...(ownerID ? { ownerID } : {}),
      });
      setRecord(saved);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Stack gap="sm" mb="md">
      <Text fw={600}>{t("recordTitle")}</Text>
      {!record.ownerConfirmedAt && (
        <Alert color="yellow">{t("ownerUnconfirmed")}</Alert>
      )}
      {error && <Alert color="red">{error}</Alert>}
      <Select
        label={t("owner")}
        data={options}
        value={ownerID}
        onChange={setOwnerID}
        disabled={!canEdit}
        searchable
      />
      <Select
        label={t("backupOwner")}
        data={options}
        value={backupOwnerID}
        onChange={setBackupOwnerID}
        disabled={!canEdit}
        clearable
        searchable
      />
      <TextInput
        label={t("purpose")}
        value={purpose}
        onChange={(event) => setPurpose(event.currentTarget.value)}
        disabled={!canEdit}
      />
      <Switch
        label={t("listed")}
        checked={listed}
        onChange={(event) => setListed(event.currentTarget.checked)}
        disabled={!canEdit}
      />
      {canEdit && (
        <Group>
          <Button onClick={() => void save()} loading={pending}>
            {t("saveRecord")}
          </Button>
          {isAdmin(user) && !record.ownerConfirmedAt && (
            <Button
              variant="light"
              onClick={() => void confirm()}
              loading={pending}
            >
              {t("confirmOwner")}
            </Button>
          )}
        </Group>
      )}
    </Stack>
  );
}

export function AgentCreateRecordFields({
  ownerID,
  purpose,
  onOwner,
  onPurpose,
}: {
  ownerID: string | null;
  purpose: string;
  onOwner: (value: string | null) => void;
  onPurpose: (value: string) => void;
}) {
  const t = useTranslations("Agents");
  const [people, setPeople] = useState<AgentRecord.Person[]>([]);
  const [required, setRequired] = useState(false);

  useEffect(() => {
    void Promise.all([client.agent.recordPeople(), client.settings.get()]).then(
      ([listed, settings]) => {
        setPeople(listed);
        setRequired(settings.governance.mode === "enforce");
      },
      () => undefined,
    );
  }, []);

  return (
    <Stack gap="sm" mb="md">
      <Select
        label={t("owner")}
        description={required ? t("ownerRequired") : t("ownerDefaults")}
        data={people.map((person) => ({
          value: person.id,
          label: person.name,
        }))}
        value={ownerID}
        onChange={onOwner}
        searchable
        clearable={!required}
      />
      <TextInput
        label={t("purpose")}
        description={required ? t("purposeRequired") : undefined}
        value={purpose}
        onChange={(event) => onPurpose(event.currentTarget.value)}
      />
    </Stack>
  );
}
