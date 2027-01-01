"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Checkbox,
  Group,
  List,
  Loader,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { Id } from "@xone/contracts/id";
import type { PersonalAgent } from "@xone/contracts/personal-agent";
import type { Promotion } from "@xone/contracts/promotion";
import type { Session } from "@xone/contracts/session";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";
import { myRequest } from "./share-status";

const MAX_EXAMPLES = 20;

interface Loaded {
  agent: PersonalAgent.Detail;
  rights: PersonalAgent.Rights;
  request: Promotion.Info | undefined;
  people: { value: string; label: string }[];
  chats: Session.Info[];
  knowledge: Map<string, string>;
}

interface Form {
  /** "company", or a team's ID. */
  audience: string;
  ownerID: string;
  backupOwnerID: string | null;
  name: string;
  purpose: string;
  /** Chats picked as test examples, in the order picked. None to begin with. */
  examples: string[];
  /** Replacements the creator wrote for an example's messages. */
  tasks: Record<string, string>;
  /** Flags the creator confirms may stay. */
  keep: string[];
}

function requestOf(form: Form): Promotion.RequestInput {
  return {
    audience:
      form.audience === "company"
        ? { kind: "company" }
        : { kind: "team", teamID: Id.Team.parse(form.audience) },
    ownerID: Id.User.parse(form.ownerID),
    backupOwnerID: form.backupOwnerID
      ? Id.User.parse(form.backupOwnerID)
      : null,
    name: form.name.trim(),
    purpose: form.purpose.trim(),
    examples: form.examples.map((sessionID) => ({
      sessionID,
      ...(form.tasks[sessionID]?.trim()
        ? { task: form.tasks[sessionID].trim() }
        : {}),
    })),
    keep: form.keep,
  };
}

async function load(agentID: string): Promise<{ loaded: Loaded; form: Form }> {
  const [me, agent, rights, request, people, chats, resources] =
    await Promise.all([
      client.auth.me(),
      client.personalAgent.get(agentID),
      client.agent.personalRights(),
      myRequest(agentID),
      client.agent.recordPeople(),
      client.session.list({ agentIDs: agentID, limit: 100 }),
      // Only names are read from it, so not being allowed to make agents does not stop the page.
      client.personalAgent
        .resources()
        .catch(() => ({ toolboxes: [], knowledgeBases: [] })),
    ]);
  // Answering asked changes starts from what was sent. Examples are always picked again.
  const sent = request?.state === "changes" ? request : undefined;
  return {
    loaded: {
      agent,
      rights,
      request,
      people: people.map((person) => ({
        value: person.id,
        label: person.name,
      })),
      chats: chats.items,
      knowledge: new Map(
        resources.knowledgeBases.map((base) => [base.id, base.name]),
      ),
    },
    form: {
      audience:
        sent?.audience.kind === "team" ? sent.audience.teamID : "company",
      ownerID: sent?.ownerID ?? me.id,
      backupOwnerID: sent?.backupOwnerID ?? null,
      name: sent?.name ?? agent.name,
      purpose: sent?.purpose ?? agent.description,
      examples: [],
      tasks: {},
      keep:
        sent?.flags.filter((flag) => flag.kept).map((flag) => flag.id) ?? [],
    },
  };
}

/** Offering a personal agent to more people: what to share, then exactly what will be, to confirm. */
export function ShareAgent({ agentID }: { agentID: string }) {
  const t = useTranslations("Share");
  const [loaded, setLoaded] = useState<Loaded>();
  const [form, setForm] = useState<Form>();
  const [shown, setShown] = useState<Promotion.Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const back = `/agents/${encodeURIComponent(agentID)}`;

  useEffect(() => {
    let current = true;
    load(agentID).then(
      (found) => {
        if (!current) return;
        setLoaded(found.loaded);
        setForm(found.form);
      },
      (cause: unknown) => current && setError(errorMessage(cause)),
    );
    return () => {
      current = false;
    };
  }, [agentID]);

  /** Shows what would be shared for these choices. */
  async function look(next: Form, notice: string | null = null) {
    setBusy(true);
    setError(notice);
    await client.promotion.preview(agentID, requestOf(next)).then(
      (found) => {
        setForm(next);
        setShown(found);
      },
      (cause: unknown) => setError(errorMessage(cause)),
    );
    setBusy(false);
  }

  async function send() {
    setBusy(true);
    setError(null);
    await client.promotion
      .submit(agentID, { ...requestOf(form!), digest: shown!.digest })
      .then(
        () => window.location.assign(back),
        (cause: unknown) => {
          if ((cause as { status?: number }).status === 409)
            return look(form!, t("changed"));
          setError(errorMessage(cause));
          setBusy(false);
        },
      );
  }

  const ready =
    loaded?.rights.submit && loaded.request?.state !== "pending" && form;

  return (
    <Stack p="lg" gap="md" maw={720} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{t("title")}</Title>
        <Anchor href={back}>{t("back")}</Anchor>
      </Group>
      {error ? <Alert color="red">{error}</Alert> : null}
      {!loaded && !error ? <Loader aria-label={t("loading")} /> : null}
      {loaded && !loaded.rights.submit ? (
        <Alert>{t("notAllowed")}</Alert>
      ) : null}
      {loaded?.request?.state === "pending" ? (
        <Alert>{t("states.pending")}</Alert>
      ) : null}
      {loaded?.request?.state === "changes" ? (
        <Alert color="yellow" title={t("states.changes")}>
          <Text size="sm">
            {t("reviewerSaid", { note: loaded.request.note ?? "" })}
          </Text>
          <Text size="sm">{t("replaces")}</Text>
        </Alert>
      ) : null}
      {ready && !shown ? (
        <Choices
          loaded={loaded}
          form={form}
          busy={busy}
          onChange={setForm}
          onReview={() => void look(form)}
        />
      ) : null}
      {ready && shown ? (
        <Confirm
          loaded={loaded}
          form={form}
          shown={shown}
          busy={busy}
          onForm={(next) => void look(next)}
          onEdit={setForm}
          onBack={() => setShown(null)}
          onSend={() => void send()}
        />
      ) : null}
    </Stack>
  );
}

function Choices({
  loaded,
  form,
  busy,
  onChange,
  onReview,
}: {
  loaded: Loaded;
  form: Form;
  busy: boolean;
  onChange: (form: Form) => void;
  onReview: () => void;
}) {
  const t = useTranslations("Share");
  return (
    <Stack gap="sm">
      <Select
        label={t("audience")}
        allowDeselect={false}
        data={[
          { value: "company", label: t("company") },
          ...loaded.rights.teams.map((team) => ({
            value: team.id,
            label: t("team", { name: team.name }),
          })),
        ]}
        value={form.audience}
        onChange={(value) =>
          onChange({ ...form, audience: value ?? "company" })
        }
      />
      <Select
        label={t("owner")}
        searchable
        allowDeselect={false}
        data={loaded.people}
        value={form.ownerID}
        onChange={(value) =>
          onChange({ ...form, ownerID: value ?? form.ownerID })
        }
      />
      <Select
        label={t("backup")}
        searchable
        clearable
        data={loaded.people.filter((person) => person.value !== form.ownerID)}
        value={form.backupOwnerID}
        onChange={(value) => onChange({ ...form, backupOwnerID: value })}
      />
      <TextInput
        label={t("name")}
        maxLength={100}
        value={form.name}
        onChange={(event) =>
          onChange({ ...form, name: event.currentTarget.value })
        }
      />
      <Textarea
        label={t("purpose")}
        autosize
        minRows={2}
        maxLength={500}
        value={form.purpose}
        onChange={(event) =>
          onChange({ ...form, purpose: event.currentTarget.value })
        }
      />
      <Checkbox.Group
        label={t("examples")}
        description={t("examplesHint")}
        value={form.examples}
        onChange={(examples) =>
          onChange({ ...form, examples: examples.slice(0, MAX_EXAMPLES) })
        }
      >
        <Stack gap={6} mt={6}>
          {loaded.chats.map((chat) => (
            <Checkbox key={chat.id} value={chat.id} label={chat.title} />
          ))}
          {loaded.chats.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("noChats")}
            </Text>
          ) : null}
        </Stack>
      </Checkbox.Group>
      <Group>
        <Button
          loading={busy}
          disabled={!form.name.trim() || !form.purpose.trim()}
          onClick={onReview}
        >
          {t("review")}
        </Button>
      </Group>
    </Stack>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Title order={3} size="h5">
        {title}
      </Title>
      {children}
    </Stack>
  );
}

/** The same candidate the reviewer receives, and what is left behind. */
function Confirm({
  loaded,
  form,
  shown,
  busy,
  onForm,
  onEdit,
  onBack,
  onSend,
}: {
  loaded: Loaded;
  form: Form;
  shown: Promotion.Confirmation;
  busy: boolean;
  /** Choices that change what would be shared, so it is looked at again. */
  onForm: (form: Form) => void;
  onEdit: (form: Form) => void;
  onBack: () => void;
  onSend: () => void;
}) {
  const t = useTranslations("Share");
  /** Example texts being written and not yet looked at. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const { spec, cases, riskTier } = shown.candidate;
  const person = (id: string | null) =>
    loaded.people.find((entry) => entry.value === id)?.label ?? t("none");
  const reads = shown.abilities.filter((ability) => ability.kind === "read");
  const writes = shown.abilities.filter((ability) => ability.kind !== "read");
  const names = (list: typeof reads) =>
    list.map((ability) => ability.name).join(", ") || t("none");
  const field = (name: string) =>
    name.startsWith("example:")
      ? t("fields.example", { number: Number(name.split(":")[1]) + 1 })
      : t.has(`fields.${name}`)
        ? t(`fields.${name}`)
        : name;
  const unapplied = Object.keys(drafts).length > 0;

  return (
    <Stack gap="md">
      <Title order={2}>{t("shared")}</Title>
      {shown.warnings.length ? (
        <Alert color="yellow" title={t("warnings")}>
          {shown.warnings.map((warning) => (
            <Text key={warning} size="sm">
              {warning}
            </Text>
          ))}
        </Alert>
      ) : null}
      <Card withBorder padding="md" data-testid="shared">
        <Stack gap="md">
          <Section title={t("name")}>
            <Text size="sm">{spec.name}</Text>
          </Section>
          <Section title={t("purpose")}>
            <Text size="sm">{form.purpose}</Text>
          </Section>
          <Section title={t("people")}>
            <Text size="sm">
              {form.audience === "company"
                ? t("company")
                : t("team", {
                    name:
                      loaded.rights.teams.find(
                        (team) => team.id === form.audience,
                      )?.name ?? "",
                  })}
            </Text>
            <Text size="sm">
              {t("ownerIs", { name: person(form.ownerID) })}
            </Text>
            <Text size="sm">
              {t("backupIs", { name: person(form.backupOwnerID) })}
            </Text>
          </Section>
          <Section title={t("description")}>
            <Text size="sm">{spec.description || t("none")}</Text>
          </Section>
          <Section title={t("instructions")}>
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              {spec.prompt || t("none")}
            </Text>
          </Section>
          <Section title={t("reads")}>
            <Text size="sm">{names(reads)}</Text>
          </Section>
          <Section title={t("writes")}>
            <Text size="sm">{names(writes)}</Text>
          </Section>
          <Section title={t("knowledge")}>
            <Text size="sm">
              {(spec.knowledgeBases ?? [])
                .map((id) => loaded.knowledge.get(id) ?? id)
                .join(", ") || t("none")}
            </Text>
          </Section>
          {riskTier ? (
            <Section title={t("tier")}>
              <Text size="sm">{t(`tiers.${riskTier}`)}</Text>
            </Section>
          ) : null}
          <Section title={t("examples")}>
            {cases.length === 0 ? <Text size="sm">{t("none")}</Text> : null}
            {cases.map((testCase, index) => {
              const id = form.examples[index]!;
              return (
                <Stack key={id} gap={4}>
                  <Textarea
                    label={testCase.name}
                    autosize
                    minRows={2}
                    maxLength={4000}
                    value={drafts[id] ?? testCase.task}
                    onChange={(event) =>
                      setDrafts({
                        ...drafts,
                        [id]: event.currentTarget.value,
                      })
                    }
                  />
                  {testCase.conversation?.type === "scripted"
                    ? testCase.conversation.turns.map((turn, at) => (
                        <Text key={at} size="sm">
                          {turn}
                        </Text>
                      ))
                    : null}
                </Stack>
              );
            })}
            {unapplied ? (
              <Button
                variant="default"
                size="xs"
                w="fit-content"
                loading={busy}
                onClick={() => {
                  const tasks = { ...form.tasks, ...drafts };
                  onEdit({ ...form, tasks });
                  setDrafts({});
                  onForm({ ...form, tasks });
                }}
              >
                {t("apply")}
              </Button>
            ) : null}
          </Section>
        </Stack>
      </Card>
      {shown.flags.length ? (
        <Section title={t("found")}>
          <Text size="sm">{t("foundHint")}</Text>
          {shown.flags.map((flag) => (
            <Checkbox
              key={flag.id}
              label={t("keep", {
                text: flag.excerpt ?? "***",
                field: field(flag.field),
              })}
              // A secret is always removed.
              disabled={busy || flag.kind === "secret"}
              checked={flag.kept}
              onChange={(event) =>
                onForm({
                  ...form,
                  keep: event.currentTarget.checked
                    ? [...form.keep, flag.id]
                    : form.keep.filter((entry) => entry !== flag.id),
                })
              }
            />
          ))}
        </Section>
      ) : null}
      <Section title={t("private")}>
        <List size="sm" data-testid="private">
          {shown.dropped.map((entry, index) => (
            <List.Item key={index}>
              {t(`dropped.${entry.kind}`)}
              {entry.detail ? `: ${entry.detail}` : ""}
            </List.Item>
          ))}
        </List>
      </Section>
      <Group>
        <Button onClick={onSend} loading={busy} disabled={unapplied}>
          {t("send")}
        </Button>
        <Button variant="default" onClick={onBack} disabled={busy}>
          {t("edit")}
        </Button>
      </Group>
    </Stack>
  );
}
