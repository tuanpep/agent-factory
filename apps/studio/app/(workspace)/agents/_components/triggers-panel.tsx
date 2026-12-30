"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Trigger } from "@xone/contracts/trigger";
import { useTranslations } from "next-intl";
import { useCallback, useState, type KeyboardEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import {
  emptyTriggerDraft,
  toKeyInput,
  toTriggerInput,
  webhookPath,
  webhookPreview,
  type DraftIssues,
  type TriggerDraft,
} from "../_lib/triggers";

const stopEnterSubmit = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key === "Enter" && !event.shiftKey) event.preventDefault();
};

/** Which of the signed-in user's conversations with this agent the trigger continues. */
function SessionFields({
  agentID,
  userID,
  draft,
  issues,
  onChange,
}: {
  agentID: string;
  userID: string;
  draft: TriggerDraft;
  issues: DraftIssues;
  onChange: (patch: Partial<TriggerDraft>) => void;
}) {
  const t = useTranslations("Agents.triggers");
  const load = useCallback(
    () => client.session.list({ agentIDs: agentID, limit: 100 }),
    [agentID],
  );
  const sessions = useResource(`agent.trigger-sessions:${agentID}`, load);
  // The trigger runs as this user, who can only hand it conversations of their own.
  const own = (sessions.data?.items ?? []).filter(
    (session) => session.userID === userID,
  );
  return (
    <>
      <Select
        label={t("sessionID")}
        description={t("sessionHint")}
        placeholder={t("sessionPlaceholder")}
        data={own.map((session) => ({
          value: session.id,
          label: session.title,
        }))}
        value={draft.sessionID || null}
        onChange={(value) => onChange({ sessionID: value ?? "" })}
        error={
          issues["session.sessionID"] ??
          (sessions.error !== undefined
            ? errorMessage(sessions.error)
            : undefined)
        }
        nothingFoundMessage={t("noSessions")}
        searchable
      />
      <Select
        label={t("whenBusy")}
        description={t("whenBusyHint")}
        data={(["skip", "queue"] as const).map((value) => ({
          value,
          label: t(`whenBusyOptions.${value}`),
        }))}
        value={draft.whenBusy ?? "skip"}
        onChange={(value) => {
          if (value === "skip" || value === "queue")
            onChange({ whenBusy: value });
        }}
        error={issues["session.whenBusy"]}
        allowDeselect={false}
      />
    </>
  );
}

export function TriggersPanel({
  agentID,
  readOnly = false,
}: {
  agentID: string;
  readOnly?: boolean;
}) {
  const t = useTranslations("Agents.triggers");
  const tKinds = useTranslations("Agents.triggers.kinds");
  const tKeys = useTranslations("Agents.triggers.keys");
  const { user } = useAuth();
  const loadTriggers = useCallback(
    () => client.trigger.list(agentID),
    [agentID],
  );
  const loadKeys = useCallback(() => client.agentKey.list(agentID), [agentID]);
  const triggers = useResource(`agent.triggers:${agentID}`, loadTriggers);
  const keys = useResource(`agent.keys:${agentID}`, loadKeys);

  const [draft, setDraft] = useState<TriggerDraft>(emptyTriggerDraft);
  const [triggerIssues, setTriggerIssues] = useState<DraftIssues>({});
  const [triggerError, setTriggerError] = useState<string>();
  const [revealedSecret, setRevealedSecret] = useState<{
    trigger: Trigger.Info;
    secret: string;
  }>();
  const [keyName, setKeyName] = useState("");
  const [keyIssue, setKeyIssue] = useState<string>();
  const [keyError, setKeyError] = useState<string>();
  const [createdKey, setCreatedKey] = useState<{
    key: string;
    info: Trigger.Key;
  }>();
  const [pending, setPending] = useState(false);

  if (triggers.data === undefined || keys.data === undefined) {
    return (
      <LoadState
        error={
          triggers.error !== undefined
            ? errorMessage(triggers.error)
            : keys.error !== undefined
              ? errorMessage(keys.error)
              : undefined
        }
        onRetry={() => {
          triggers.reload();
          keys.reload();
        }}
      />
    );
  }

  const updateDraft = (patch: Partial<TriggerDraft>) => {
    setDraft((last) => ({ ...last, ...patch }));
    setTriggerIssues({});
    setTriggerError(undefined);
  };

  async function act(
    work: () => Promise<void>,
    onError: (cause: unknown) => void,
  ) {
    setPending(true);
    try {
      await work();
    } catch (cause) {
      onError(cause);
    } finally {
      setPending(false);
    }
  }

  async function createTrigger() {
    const found = toTriggerInput(draft, user.id);
    if ("issues" in found) {
      setTriggerIssues(found.issues);
      return;
    }
    setTriggerIssues({});
    await act(
      async () => {
        const result = await client.trigger.create(agentID, found.input);
        setDraft(emptyTriggerDraft());
        setRevealedSecret(
          result.secret
            ? { trigger: result.trigger, secret: result.secret }
            : undefined,
        );
        triggers.reload();
      },
      (cause) => {
        const mapped = mapError(cause);
        setTriggerError(mapped.message);
        setTriggerIssues(mapped.issues);
      },
    );
  }

  async function rotate(triggerID: string) {
    setTriggerError(undefined);
    await act(
      async () => {
        const result = await client.trigger.rotate(agentID, triggerID);
        setRevealedSecret(
          result.secret
            ? { trigger: result.trigger, secret: result.secret }
            : undefined,
        );
        triggers.reload();
      },
      (cause) => setTriggerError(errorMessage(cause)),
    );
  }

  async function remove(triggerID: string) {
    setTriggerError(undefined);
    await act(
      async () => {
        await client.trigger.remove(agentID, triggerID);
        triggers.reload();
      },
      (cause) => setTriggerError(errorMessage(cause)),
    );
  }

  async function createKey() {
    const found = toKeyInput(keyName);
    if ("issues" in found) {
      setKeyIssue(found.issues.name ?? found.issues.form);
      return;
    }
    setKeyIssue(undefined);
    setKeyError(undefined);
    await act(
      async () => {
        const result = await client.agentKey.create(agentID, found.input);
        setCreatedKey(result);
        setKeyName("");
        keys.reload();
      },
      (cause) => {
        const mapped = mapError(cause);
        setKeyError(mapped.message);
        setKeyIssue(mapped.issues.name ?? mapped.issues.form);
      },
    );
  }

  async function revoke(keyID: string) {
    setKeyError(undefined);
    await act(
      async () => {
        await client.agentKey.revoke(agentID, keyID);
        keys.reload();
      },
      (cause) => setKeyError(errorMessage(cause)),
    );
  }

  const templatePreview =
    draft.kind === "webhook" ? webhookPreview(draft.taskTemplate) : undefined;

  return (
    <Stack gap="xl">
      <FormSection
        id="triggers"
        title={t("title")}
        description={t("description")}
      >
        {revealedSecret && (
          <Alert color="blue" title={t("secretOnce")} role="status">
            <Stack gap={4}>
              <Text size="sm">
                {t("webhookPath")}:{" "}
                <code>{webhookPath(revealedSecret.trigger.id)}</code>
              </Text>
              <Text size="sm">
                {t("secretHeader")}{" "}
                <code data-testid="trigger-secret">
                  {revealedSecret.secret}
                </code>
              </Text>
            </Stack>
          </Alert>
        )}
        {triggerError && (
          <Alert color="red" role="alert">
            {triggerError}
          </Alert>
        )}
        {triggers.data.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("empty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {triggers.data.map((trigger) => (
              <Card key={trigger.id} withBorder padding="sm" radius="sm">
                <Stack gap="xs">
                  <Group justify="space-between" gap="xs">
                    <Group gap="xs">
                      <Badge variant="light">{tKinds(trigger.kind)}</Badge>
                      {!trigger.enabled && (
                        <Badge color="gray">{t("disabled")}</Badge>
                      )}
                    </Group>
                    {!readOnly && (
                      <Group gap="xs">
                        {trigger.kind === "webhook" && (
                          <Button
                            type="button"
                            size="xs"
                            variant="default"
                            disabled={pending}
                            onClick={() => void rotate(trigger.id)}
                          >
                            {t("rotate")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="subtle"
                          color="red"
                          disabled={pending}
                          onClick={() => void remove(trigger.id)}
                        >
                          {t("remove")}
                        </Button>
                      </Group>
                    )}
                  </Group>
                  {trigger.kind === "cron" && (
                    <Text size="sm">
                      {t("schedule")}: <code>{trigger.schedule}</code>
                    </Text>
                  )}
                  {trigger.kind === "webhook" && (
                    <Text size="sm">
                      {t("webhookPath")}: <code>{webhookPath(trigger.id)}</code>
                    </Text>
                  )}
                  {trigger.taskTemplate !== undefined && (
                    <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                      {trigger.taskTemplate}
                    </Text>
                  )}
                  {trigger.inputMap !== undefined && (
                    <Text size="xs" c="dimmed">
                      {t("inputMap")}:{" "}
                      <code>{JSON.stringify(trigger.inputMap)}</code>
                    </Text>
                  )}
                  {trigger.inputs !== undefined && (
                    <Text size="xs" c="dimmed">
                      {t("inputs")}:{" "}
                      <code>{JSON.stringify(trigger.inputs)}</code>
                    </Text>
                  )}
                  {trigger.session?.mode === "continue" && (
                    <Text size="xs" c="dimmed">
                      {t("sessionContinue")}:{" "}
                      <code>{trigger.session.sessionID}</code>
                      {" · "}
                      {t(`whenBusyOptions.${trigger.session.whenBusy}`)}
                    </Text>
                  )}
                  <Text size="xs" c="dimmed">
                    {t("runAs")}: {trigger.runAs}
                  </Text>
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
        {!readOnly && (
          <Stack gap="sm">
            <Select
              label={t("kind")}
              data={Trigger.Kind.options.map((value) => ({
                value,
                label: tKinds(value),
              }))}
              value={draft.kind}
              onChange={(value) => {
                if (value === "cron" || value === "webhook")
                  updateDraft({ kind: value });
              }}
              allowDeselect={false}
            />
            {draft.kind === "cron" && (
              <TextInput
                label={t("schedule")}
                description={t("scheduleHint")}
                value={draft.schedule}
                onChange={(event) =>
                  updateDraft({ schedule: event.currentTarget.value })
                }
                error={triggerIssues.schedule}
                onKeyDown={stopEnterSubmit}
              />
            )}
            <Textarea
              label={t("taskTemplate")}
              description={t("templateHint")}
              value={draft.taskTemplate}
              onChange={(event) =>
                updateDraft({ taskTemplate: event.currentTarget.value })
              }
              error={triggerIssues.taskTemplate}
              minRows={3}
              onKeyDown={stopEnterSubmit}
            />
            {templatePreview !== undefined && (
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  {t("previewTitle")}
                </Text>
                <Text size="xs" c="dimmed">
                  {t("previewHint")}
                </Text>
                <Code
                  block
                  data-testid="trigger-template-preview"
                  style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                >
                  {templatePreview}
                </Code>
              </Stack>
            )}
            {draft.kind === "webhook" && (
              <Textarea
                label={t("inputMap")}
                description={t("inputMapHint")}
                value={draft.inputMap ?? ""}
                onChange={(event) =>
                  updateDraft({ inputMap: event.currentTarget.value })
                }
                error={triggerIssues.inputMap}
                minRows={2}
                onKeyDown={stopEnterSubmit}
              />
            )}
            <Textarea
              label={t("inputs")}
              description={t("inputsHint")}
              value={draft.inputs ?? ""}
              onChange={(event) =>
                updateDraft({ inputs: event.currentTarget.value })
              }
              error={triggerIssues.inputs}
              minRows={2}
              onKeyDown={stopEnterSubmit}
            />
            <Select
              label={t("session")}
              data={[
                { value: "new", label: t("sessionNew") },
                { value: "continue", label: t("sessionContinue") },
              ]}
              value={draft.session ?? "new"}
              onChange={(value) => {
                if (value === "new" || value === "continue")
                  updateDraft({ session: value });
              }}
              allowDeselect={false}
            />
            {draft.session === "continue" && (
              <SessionFields
                agentID={agentID}
                userID={user.id}
                draft={draft}
                issues={triggerIssues}
                onChange={updateDraft}
              />
            )}
            <Switch
              label={t("enabled")}
              checked={draft.enabled}
              onChange={(event) =>
                updateDraft({ enabled: event.currentTarget.checked })
              }
            />
            <Button
              type="button"
              w="fit-content"
              loading={pending}
              onClick={() => void createTrigger()}
            >
              {t("create")}
            </Button>
          </Stack>
        )}
      </FormSection>

      <FormSection
        id="api-keys"
        title={tKeys("title")}
        description={tKeys("description")}
      >
        {createdKey && (
          <Alert color="blue" title={tKeys("once")} role="status">
            <Stack gap={4}>
              <Text size="sm">
                <code data-testid="agent-key">{createdKey.key}</code>
              </Text>
              <Text size="sm" c="dimmed">
                {tKeys("hint")}
              </Text>
            </Stack>
          </Alert>
        )}
        {keyError && (
          <Alert color="red" role="alert">
            {keyError}
          </Alert>
        )}
        {keys.data.length === 0 ? (
          <Text size="sm" c="dimmed">
            {tKeys("empty")}
          </Text>
        ) : (
          <Stack gap="sm">
            {keys.data.map((key) => (
              <Card key={key.id} withBorder padding="sm" radius="sm">
                <Group justify="space-between" gap="xs">
                  <Stack gap={2}>
                    <Text size="sm" fw={500}>
                      {key.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {key.revokedAt ? tKeys("revoked") : tKeys("active")}
                    </Text>
                  </Stack>
                  {key.revokedAt ? (
                    <Badge color="gray">{tKeys("revoked")}</Badge>
                  ) : (
                    !readOnly && (
                      <Button
                        type="button"
                        size="xs"
                        variant="default"
                        disabled={pending}
                        onClick={() => void revoke(key.id)}
                      >
                        {tKeys("revoke")}
                      </Button>
                    )
                  )}
                </Group>
              </Card>
            ))}
          </Stack>
        )}
        {!readOnly && (
          <Group align="flex-end" gap="sm">
            <TextInput
              label={tKeys("name")}
              value={keyName}
              error={keyIssue}
              onChange={(event) => {
                setKeyName(event.currentTarget.value);
                setKeyIssue(undefined);
                setKeyError(undefined);
              }}
              onKeyDown={stopEnterSubmit}
            />
            <Button
              type="button"
              loading={pending}
              onClick={() => void createKey()}
            >
              {tKeys("create")}
            </Button>
          </Group>
        )}
      </FormSection>
    </Stack>
  );
}
