"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  List,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { AgentSuggestion } from "@xone/contracts/agent-suggestion";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import type { AgentDraft } from "../_lib/agent-form";
import { applyRefinement, refineCurrent } from "../_lib/agent-suggestion";

type Turn = {
  request: string;
  proposal: AgentSuggestion.Info;
  applied: boolean;
};

/** Change the draft by saying what should be different. Nothing is saved: applying only fills the editor. */
export function RefinePanel({
  draft,
  provider,
  toolboxes,
  disabled,
  onApply,
}: {
  draft: AgentDraft;
  provider: string | undefined;
  toolboxes: Toolbox.Summary[];
  disabled: boolean;
  onApply: (patch: Partial<AgentDraft>) => void;
}) {
  const t = useTranslations("Agents.refine");
  const [request, setRequest] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const names = new Map(toolboxes.map((box) => [box.id as string, box.name]));

  async function ask() {
    setBusy(true);
    setError(undefined);
    try {
      const proposal = await client.agent.suggest({
        description: request,
        current: refineCurrent(draft),
        ...(provider
          ? { provider: provider as AgentSuggestion.Input["provider"] }
          : {}),
      });
      setTurns((last) => [...last, { request, proposal, applied: false }]);
      setRequest("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      withBorder
      padding="sm"
      radius="sm"
      component="section"
      aria-label={t("title")}
    >
      <Stack gap="sm">
        <Text fw={600}>{t("title")}</Text>
        <Text size="sm" c="dimmed">
          {t("description")}
        </Text>
        {turns.map((turn, index) => {
          const next = applyRefinement(draft, turn.proposal);
          const before = draft.tools.map((tool) => tool.ref);
          const after = next.tools.map((tool) => tool.ref);
          const named = (refs: string[]) =>
            refs.map((ref) => names.get(ref) ?? ref).join(", ");
          const added = after.filter((ref) => !before.includes(ref));
          const removed = before.filter((ref) => !after.includes(ref));
          return (
            <Stack key={index} gap={4}>
              <Text size="sm" fw={600}>
                {turn.request}
              </Text>
              {turn.applied ? (
                <Text size="sm" c="dimmed">
                  {t("applied")}
                </Text>
              ) : (
                <>
                  <List size="sm" spacing={2}>
                    {next.prompt !== (draft.prompt ?? "") && (
                      <List.Item>
                        {t("instructions", { text: next.prompt ?? "" })}
                      </List.Item>
                    )}
                    {added.length > 0 && (
                      <List.Item>
                        {t("added", { names: named(added) })}
                      </List.Item>
                    )}
                    {removed.length > 0 && (
                      <List.Item>
                        {t("removed", { names: named(removed) })}
                      </List.Item>
                    )}
                  </List>
                  <Group>
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      disabled={disabled}
                      onClick={() => {
                        onApply(next);
                        setTurns((last) =>
                          last.map((entry, at) =>
                            at === index ? { ...entry, applied: true } : entry,
                          ),
                        );
                      }}
                    >
                      {t("apply")}
                    </Button>
                  </Group>
                </>
              )}
            </Stack>
          );
        })}
        <Textarea
          label={t("request")}
          placeholder={t("placeholder")}
          autosize
          minRows={2}
          maxLength={4000}
          value={request}
          disabled={disabled}
          onChange={(event) => setRequest(event.currentTarget.value)}
        />
        <Group>
          <Button
            type="button"
            size="xs"
            loading={busy}
            disabled={disabled || !request.trim()}
            onClick={() => void ask()}
          >
            {t("send")}
          </Button>
        </Group>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}
