"use client";

import { AgentSpec } from "@xone/contracts/agent-spec";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useDirtyGuard } from "@/app/_components/dirty-guard";
import type { SaveState } from "@/app/_components/save-status";
import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { invalidate, useAction } from "@/app/_lib/use-request";
import {
  emptyDraft,
  toDraft,
  toInput,
  type AgentDraft,
} from "../_lib/agent-form";
import { fetchAgentDraft, saveAgentDraft } from "../_lib/history";

type Release = {
  revision?: number;
  hash?: string;
  labels?: Record<string, number>;
};

export function useOutputMessages() {
  const t = useTranslations("Agents.outputs.issues");
  return {
    fieldName: t("fieldName"),
    duplicateField: t("duplicateField"),
    preservedField: t("preservedField"),
    options: t("options"),
    schemaRoot: t("schemaRoot"),
    schema: t("schema"),
    fileName: t("fileName"),
    duplicateFile: t("duplicateFile"),
  };
}

/** The edited draft, its saved baseline and revision, and how saving, conflicts and reloading move between them. */
export function useAgentDraft({
  id,
  detail,
  draftRecord,
  readOnly,
  onReload,
  onIssues,
  onClearIssues,
  createFields,
}: {
  id?: string;
  detail?: AgentSpec.Detail;
  draftRecord?: AgentSpec.Draft;
  readOnly: boolean;
  onReload?: () => void;
  onIssues: (found: Issues) => void;
  onClearIssues: () => void;
  createFields?: { ownerID?: string; purpose?: string };
}) {
  const tRules = useTranslations("Rules");
  const tCompletion = useTranslations("Agents.completion.issues");
  const outputMessages = useOutputMessages();
  const router = useRouter();
  const initialSpec = draftRecord?.spec ?? detail?.spec;
  const [draft, setDraft] = useState<AgentDraft>(() =>
    initialSpec ? toDraft(initialSpec) : emptyDraft(),
  );
  const [baseline, setBaseline] = useState<AgentDraft>(draft);
  const [release, setRelease] = useState<Release>(() =>
    draftRecord
      ? {
          revision: draftRecord.revision,
          hash: draftRecord.hash,
          labels: draftRecord.labels ?? {},
        }
      : {},
  );
  const [serverErrors, setServerErrors] = useState<AgentSpec.FieldError[]>(
    () => draftRecord?.errors ?? detail?.errors ?? [],
  );
  const [saveError, setSaveError] = useState<string>();
  const [conflict, setConflict] = useState<{
    message: string;
    current?: AgentSpec.Draft;
  }>();
  const [reloadOpen, setReloadOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const { pending, runDetailed } = useAction();
  const guard = useDirtyGuard(draft, baseline, { disabled: readOnly });

  const update = (patch: Partial<AgentDraft>) => {
    setDraft((last) => ({ ...last, ...patch }));
    setSaved(false);
    setSaveError(undefined);
  };

  function applyRelease(record: AgentSpec.Draft) {
    setRelease({
      revision: record.revision,
      hash: record.hash,
      labels: record.labels ?? {},
    });
    setServerErrors(record.errors ?? []);
  }

  /** Makes a server draft both the edited values and the baseline. */
  function adopt(record: AgentSpec.Draft) {
    const next = toDraft(record.spec);
    setDraft(next);
    setBaseline(next);
    applyRelease(record);
  }

  function fail(failure: unknown) {
    const mapped = mapError(failure);
    setSaveError(mapped.message);
    if (Object.keys(mapped.issues).length > 0) onIssues(mapped.issues);
  }

  async function submit() {
    if (readOnly || pending || conflict) return;
    const ruleMessages = {
      tool: tRules("issues.tool"),
      duplicate: tRules("issues.duplicate"),
    };
    const found = toInput(draft, ruleMessages, "", outputMessages, {
      empty: tCompletion("empty"),
      number: tCompletion("number"),
    });
    if ("issues" in found) {
      onIssues(found.issues);
      setSaveError(undefined);
      return;
    }
    onClearIssues();
    setSaveError(undefined);
    if (!id) {
      const result = await runDetailed(() =>
        client.agent.create({
          ...found.input,
          ...(createFields?.ownerID ? { ownerID: createFields.ownerID } : {}),
          ...(createFields?.purpose ? { purpose: createFields.purpose } : {}),
        }),
      );
      if ("failure" in result) return fail(result.failure);
      invalidate("agent");
      router.push(`/agents/${result.value.id}`);
      return;
    }
    const result = await runDetailed(() =>
      saveAgentDraft(id, found.input, release.revision),
    );
    if ("failure" in result) {
      const foundConflict = conflictOf(result.failure);
      if (!foundConflict) return fail(result.failure);
      const parsed = AgentSpec.Draft.safeParse(foundConflict.current);
      setConflict({
        message: errorMessage(result.failure),
        ...(parsed.success ? { current: parsed.data } : {}),
      });
      return;
    }
    adopt(result.value);
    setSaved(true);
    setConflict(undefined);
    setSaveError(undefined);
    invalidate("agent");
    onReload?.();
  }

  async function remove() {
    if (!id) return false;
    const result = await runDetailed(() => client.agent.remove(id));
    if ("failure" in result) {
      setSaveError(errorMessage(result.failure));
      return false;
    }
    invalidate("agent");
    router.push("/agents");
    return true;
  }

  async function applyReload(): Promise<boolean> {
    let current = conflict?.current;
    if (!current && id) {
      try {
        current = await fetchAgentDraft(id);
      } catch (cause) {
        setSaveError(errorMessage(cause));
        return false;
      }
    }
    if (current) adopt(current);
    setConflict(undefined);
    onClearIssues();
    setSaveError(undefined);
    setSaved(false);
    onReload?.();
    return true;
  }

  const saveState: SaveState = pending
    ? "saving"
    : saveError || conflict
      ? "error"
      : guard.dirty
        ? "dirty"
        : saved
          ? "saved"
          : "clean";

  return {
    draft,
    update,
    release,
    applyRelease,
    serverErrors,
    saveError,
    saveState,
    conflict,
    pending,
    guard,
    submit,
    remove,
    reload: {
      opened: reloadOpen,
      ask: () => setReloadOpen(true),
      close: () => setReloadOpen(false),
      apply: applyReload,
      /** Unsaved edits are only dropped after the builder confirms. */
      request: () => {
        if (guard.dirty) setReloadOpen(true);
        else void applyReload();
      },
    },
  };
}
