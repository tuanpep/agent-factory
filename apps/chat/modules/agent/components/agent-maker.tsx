"use client";

import {
  Alert,
  Anchor,
  Button,
  Checkbox,
  Group,
  List,
  Loader,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import type { PersonalAgent } from "@xone/contracts/personal-agent";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { client } from "@/modules/auth/client";
import { errorMessage } from "../lib/format";
import { FROM_KEY } from "../lib/personal-agent";
import { AgentSchedules } from "./agent-schedules";
import { ShareStatus } from "./share-status";

const POLL_MS = 1000;
const POLLS = 60;

interface Draft {
  name: string;
  description: string;
  prompt: string;
  /** Operations chosen per toolbox. */
  tools: Record<string, string[]>;
  knowledgeBases: PersonalAgent.Detail["knowledgeBases"];
}

function draftOf(
  detail: PersonalAgent.Detail,
  resources: PersonalAgent.Resources,
): Draft {
  return {
    name: detail.name,
    description: detail.description,
    prompt: detail.prompt,
    tools: Object.fromEntries(
      detail.tools.map((ref) => [
        ref.toolbox,
        ref.tools ??
          resources.toolboxes
            .find((box) => box.toolbox === ref.toolbox)
            ?.operations.map((entry) => entry.operation) ??
          [],
      ]),
    ),
    knowledgeBases: detail.knowledgeBases,
  };
}

function inputOf(draft: Draft, trial: boolean) {
  return {
    name: draft.name.trim(),
    description: draft.description,
    prompt: draft.prompt,
    tools: Object.entries(draft.tools).flatMap(([toolbox, tools]) =>
      tools.length
        ? [
            {
              toolbox:
                toolbox as PersonalAgent.Detail["tools"][number]["toolbox"],
              tools,
            },
          ]
        : [],
    ),
    knowledgeBases: draft.knowledgeBases,
    trial,
  };
}

/** Makes a personal agent from a description, or edits the one named. Nothing is kept until the person saves. */
export function AgentMaker({ agentID }: { agentID?: string }) {
  const t = useTranslations("Maker");
  const [resources, setResources] = useState<PersonalAgent.Resources | null>(
    null,
  );
  const [description, setDescription] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<PersonalAgent.Detail | null>(null);
  const [task, setTask] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    "propose" | "try" | "save" | "delete" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [blocked, setBlocked] = useState(false);
  /** Shared with others now, so no longer a personal agent to edit here. */
  const [shared, setShared] = useState(false);
  const onShared = useCallback(() => setShared(true), []);
  /** The conversation a trial ran in, removed with the trial. */
  const session = useRef<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const from = sessionStorage.getItem(FROM_KEY);
    sessionStorage.removeItem(FROM_KEY);
    const load = async () => {
      if (!agentID) {
        const found = await client.personalAgent.resources();
        if (!alive.current) return;
        setResources(found);
        if (from) setDescription(from);
        return;
      }
      const saved = await client.personalAgent.get(agentID);
      // Without the right to make agents there is nothing to choose from, and the saved choice stays.
      const found = await client.personalAgent
        .resources()
        .catch(() => ({ toolboxes: [], knowledgeBases: [] }));
      if (!alive.current) return;
      setResources(found);
      setDetail(saved);
      setDraft(draftOf(saved, found));
    };
    void load().catch((cause: unknown) => {
      if (!alive.current) return;
      setError(errorMessage(cause));
      setBlocked(true);
    });
    return () => {
      alive.current = false;
    };
  }, [agentID]);

  // A trial's conversation does not outlast the page, so leaving halfway leaves nothing in the history.
  useEffect(() => {
    const drop = () => {
      if (!session.current) return;
      void fetch(`/api/sessions/${encodeURIComponent(session.current)}`, {
        method: "DELETE",
        keepalive: true,
      });
    };
    window.addEventListener("pagehide", drop);
    return () => window.removeEventListener("pagehide", drop);
  }, []);

  async function run(
    kind: NonNullable<typeof busy>,
    work: () => Promise<void>,
  ) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    await work().catch((cause: unknown) => setError(errorMessage(cause)));
    if (alive.current) setBusy(null);
  }

  const forgetSession = async () => {
    const id = session.current;
    session.current = null;
    if (id) await client.session.remove(id).catch(() => undefined);
  };

  const propose = () =>
    run("propose", async () => {
      const proposal = await client.personalAgent.suggest({
        description: description.trim(),
      });
      // The server dropped the trial when it was asked again.
      await forgetSession();
      setDetail(null);
      setAnswer(null);
      setDraft({
        name: proposal.name,
        description: proposal.description,
        prompt: proposal.prompt,
        tools: Object.fromEntries(
          proposal.tools.map((box) => [
            box.toolbox,
            box.operations.map((entry) => entry.operation),
          ]),
        ),
        knowledgeBases: proposal.knowledgeBases.map((base) => base.id),
      });
    });

  /** Saves what is in the form: as a trial until the person keeps it. */
  async function store(trial: boolean) {
    const input = inputOf(draft!, trial);
    const id = agentID ?? detail?.id;
    const saved = id
      ? await client.personalAgent.update(id, input)
      : await client.personalAgent.create(input);
    setDetail(saved);
    return saved;
  }

  const tryIt = () =>
    run("try", async () => {
      setAnswer(null);
      const saved = await store(true);
      await forgetSession();
      const conversation = await client.session.create({ agentID: saved.id });
      session.current = conversation.id;
      let current = await client.run.create({
        agentID: saved.id,
        sessionID: conversation.id,
        task: task.trim(),
      });
      for (
        let poll = 0;
        current.status === "running" && poll < POLLS && alive.current;
        poll++
      ) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        current = await client.run.get(current.id);
      }
      if (current.status === "running") return setNotice(t("stillWorking"));
      setAnswer(current.answer || t("noAnswer"));
    });

  const save = () =>
    run("save", async () => {
      const saved = await store(false);
      await forgetSession();
      if (agentID) return setNotice(t("saved"));
      window.location.assign(`/agents/${encodeURIComponent(saved.id)}`);
    });

  const leave = () =>
    run("delete", async () => {
      await forgetSession();
      const id = agentID ?? detail?.id;
      if (id) await client.personalAgent.remove(id);
      window.location.assign("/directory");
    });

  const toggleTool = (toolbox: string, operation: string, on: boolean) =>
    setDraft((current) => {
      const chosen = current!.tools[toolbox] ?? [];
      return {
        ...current!,
        tools: {
          ...current!.tools,
          [toolbox]: on
            ? [...chosen, operation]
            : chosen.filter((name) => name !== operation),
        },
      };
    });

  /** What the form asks for, in the words of the tools and knowledge bases themselves. */
  const reads = draft
    ? [
        ...(resources?.toolboxes ?? []).flatMap((box) =>
          box.operations
            .filter((entry) =>
              draft.tools[box.toolbox]?.includes(entry.operation),
            )
            .map((entry) => `${box.name}: ${entry.description || entry.tool}`),
        ),
        ...(resources?.knowledgeBases ?? [])
          .filter((base) => draft.knowledgeBases.includes(base.id))
          .map((base) => base.name),
      ]
    : [];

  return (
    <Stack p="lg" gap="md" maw={720} mx="auto">
      <Group justify="space-between">
        <Title order={1}>{agentID ? t("editTitle") : t("title")}</Title>
        <Anchor href="/directory">{t("back")}</Anchor>
      </Group>
      {error && !shared ? <Alert color="red">{error}</Alert> : null}
      {!resources && !blocked ? <Loader aria-label={t("loading")} /> : null}
      {resources && !agentID ? (
        <Stack gap="xs">
          <Textarea
            label={t("describe")}
            placeholder={t("describeHint")}
            autosize
            minRows={3}
            maxLength={4000}
            value={description}
            onChange={(event) => setDescription(event.currentTarget.value)}
          />
          <Group>
            <Button
              variant={draft ? "default" : "filled"}
              onClick={() => void propose()}
              loading={busy === "propose"}
              disabled={!description.trim() || busy !== null}
            >
              {t("propose")}
            </Button>
          </Group>
        </Stack>
      ) : null}
      {draft && resources && !shared ? (
        <>
          <TextInput
            label={t("name")}
            maxLength={100}
            value={draft.name}
            onChange={(event) =>
              setDraft({ ...draft, name: event.currentTarget.value })
            }
          />
          <Textarea
            label={t("instructions")}
            autosize
            minRows={4}
            maxRows={16}
            value={draft.prompt}
            onChange={(event) =>
              setDraft({ ...draft, prompt: event.currentTarget.value })
            }
          />
          {resources.toolboxes.map((box) => (
            <Stack key={box.toolbox} gap={6}>
              <Text fw={600} size="sm">
                {box.name}
              </Text>
              {box.operations.map((entry) => (
                <Checkbox
                  key={entry.operation}
                  label={entry.description || entry.tool}
                  checked={
                    draft.tools[box.toolbox]?.includes(entry.operation) ?? false
                  }
                  onChange={(event) =>
                    toggleTool(
                      box.toolbox,
                      entry.operation,
                      event.currentTarget.checked,
                    )
                  }
                />
              ))}
            </Stack>
          ))}
          {resources.knowledgeBases.length ? (
            <Checkbox.Group
              label={t("knowledge")}
              value={draft.knowledgeBases}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  knowledgeBases:
                    value as PersonalAgent.Detail["knowledgeBases"],
                })
              }
            >
              <Stack gap={6} mt={6}>
                {resources.knowledgeBases.map((base) => (
                  <Checkbox key={base.id} value={base.id} label={base.name} />
                ))}
              </Stack>
            </Checkbox.Group>
          ) : null}
          <Alert title={t("accessTitle")}>
            <Stack gap="xs">
              {reads.length ? (
                <List size="sm">
                  {reads.map((line) => (
                    <List.Item key={line}>{line}</List.Item>
                  ))}
                </List>
              ) : (
                <Text size="sm">{t("readsNothing")}</Text>
              )}
              <Text size="sm">{t("cannotChange")}</Text>
            </Stack>
          </Alert>
          {!agentID ? (
            <Stack gap="xs">
              <Textarea
                label={t("tryLabel")}
                autosize
                minRows={2}
                value={task}
                onChange={(event) => setTask(event.currentTarget.value)}
              />
              <Group>
                <Button
                  variant="default"
                  onClick={() => void tryIt()}
                  loading={busy === "try"}
                  disabled={
                    !task.trim() ||
                    !draft.name.trim() ||
                    !draft.prompt.trim() ||
                    busy !== null
                  }
                >
                  {t("try")}
                </Button>
              </Group>
              {answer !== null ? (
                <Alert color="gray" title={t("answer")} role="status">
                  <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                    {answer}
                  </Text>
                </Alert>
              ) : null}
            </Stack>
          ) : null}
          {notice ? (
            <Alert color="teal" role="status">
              {notice}
            </Alert>
          ) : null}
          <Group>
            <Button
              onClick={() => void save()}
              loading={busy === "save"}
              disabled={
                !draft.name.trim() || !draft.prompt.trim() || busy !== null
              }
            >
              {t("save")}
            </Button>
            {agentID ? (
              <>
                <Anchor href={`/?agent=${encodeURIComponent(agentID)}`}>
                  {t("chat")}
                </Anchor>
                <Button
                  color="red"
                  variant={confirming ? "filled" : "subtle"}
                  onClick={() =>
                    confirming ? void leave() : setConfirming(true)
                  }
                  loading={busy === "delete"}
                  disabled={busy !== null}
                >
                  {confirming ? t("confirmDelete") : t("delete")}
                </Button>
              </>
            ) : (
              <Button
                variant="subtle"
                onClick={() => void leave()}
                disabled={busy !== null}
              >
                {t("discard")}
              </Button>
            )}
          </Group>
        </>
      ) : null}
      {agentID ? <ShareStatus agentID={agentID} onShared={onShared} /> : null}
      {agentID && detail && !shared ? (
        <AgentSchedules agentID={agentID} />
      ) : null}
    </Stack>
  );
}
