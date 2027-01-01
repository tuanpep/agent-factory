"use client";

import { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { AuthorOnly } from "@/app/_components/auth/admin-only";
import { useAuth } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound, statusOf } from "@/app/_lib/errors";
import { canMaintainItem } from "@/app/_lib/maintainers";
import { isAdmin } from "@/app/_lib/roles";
import { useResource } from "@/app/_lib/use-request";
import { fetchAgentDraft } from "../_lib/history";
import { AgentEditor } from "./agent-editor";
import { JobDescriptionNote } from "./job-description";
import {
  AgentCreateRecordFields,
  AgentRecordPanel,
} from "./agent-record-panel";
import { AgentAutonomyPanel } from "./agent-autonomy-panel";
import { ReleaseCosts } from "./release-costs";
import { SaveAsTemplate } from "./agent-templates";

const loadAgentSpecs = () => client.agent.specs();
/**
 * Definitions are admin-only. The editor only needs the other agents to choose subagents from, so a contributor's
 * choices are the agents they can run.
 */
const loadRunnableAgents = async () =>
  (await client.agent.list()).map(({ id, name, mode }) => ({
    spec: AgentSpec.Info.parse({ id, name, mode }),
    errors: [],
    revision: 0,
  }));
const loadRegistry = () => client.registry.items();
const loadToolboxes = () => client.toolbox.list();
const loadProviders = () => client.provider.list();

type EditorOptions = {
  items: Registry.Item[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
};

function useEditorOptions(): {
  options?: EditorOptions;
  error?: string;
  onRetry: () => void;
} {
  const { user } = useAuth();
  const admin = isAdmin(user);
  const specs = useResource(
    admin ? "agent.specs" : "agent.choices",
    admin ? loadAgentSpecs : loadRunnableAgents,
  );
  const registry = useResource("registry.items", loadRegistry);
  const toolboxes = useResource("toolbox.list", loadToolboxes);
  const providers = useResource("provider.list", loadProviders);
  const resources = [specs, registry, toolboxes, providers];
  const failed = resources.find(
    (resource) => resource.data === undefined && resource.error !== undefined,
  );
  const pending = resources.some(
    (resource) => resource.data === undefined && resource.error === undefined,
  );
  const onRetry = () =>
    resources.forEach((resource) => {
      if (resource.error !== undefined) resource.reload();
    });
  if (failed) return { error: errorMessage(failed.error), onRetry };
  if (pending) return { onRetry };
  return {
    options: {
      items: registry.data ?? [],
      agents: specs.data ?? [],
      toolboxes: toolboxes.data ?? [],
      providers: providers.data ?? [],
    },
    onRetry,
  };
}

function NewAgentContent() {
  const { options, error, onRetry } = useEditorOptions();
  const [ownerID, setOwnerID] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  if (!options) return <LoadState error={error} onRetry={onRetry} />;
  return (
    <>
      <AgentCreateRecordFields
        ownerID={ownerID}
        purpose={purpose}
        onOwner={setOwnerID}
        onPurpose={setPurpose}
      />
      <AgentEditor
        {...options}
        readOnly={false}
        createFields={{
          ...(ownerID ? { ownerID } : {}),
          ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
        }}
      />
    </>
  );
}

/** Create route: admins and workspace builders only. */
export function AgentNewPage() {
  return (
    <AuthorOnly>
      <NewAgentContent />
    </AuthorOnly>
  );
}

function ExistingAgent({
  id,
  options,
  user,
}: {
  id: string;
  options: EditorOptions;
  user: ReturnType<typeof useAuth>["user"];
}) {
  const t = useTranslations("Agents");
  const loadDetail = useCallback(() => client.agent.get(id), [id]);
  const loadDraft = useCallback(() => fetchAgentDraft(id), [id]);
  const detail = useResource(`agent.detail:${id}`, loadDetail);
  const draft = useResource(`agent:${id}:draft`, loadDraft);
  const readOnly = !canMaintainItem(user, detail.data?.maintainers);
  const onReload = useCallback(() => {
    detail.reload();
    draft.reload();
  }, [detail, draft]);

  if (!detail.data || !draft.data) {
    // Contributors may run every agent, but only its maintainers may read its definition.
    if (statusOf(detail.error) === 403 || statusOf(draft.error) === 403) {
      return (
        <PageContainer variant="agent">
          <EmptyState
            tone="notFound"
            title={t("notMaintainerTitle")}
            description={t("notMaintainerDescription")}
            action={{ label: t("backToList"), href: "/agents" }}
          />
        </PageContainer>
      );
    }
    const notFound =
      (detail.error && isNotFound(detail.error)) ||
      (draft.error && isNotFound(draft.error));
    if (notFound) {
      return (
        <PageContainer variant="agent">
          <EmptyState
            tone="notFound"
            title={t("notFoundTitle")}
            description={t("notFoundDescription")}
            action={{ label: t("backToList"), href: "/agents" }}
          />
        </PageContainer>
      );
    }
    const error = detail.error ?? draft.error;
    return (
      <LoadState
        error={error ? errorMessage(error) : undefined}
        onRetry={() => {
          detail.reload();
          draft.reload();
        }}
      />
    );
  }
  return (
    <>
      <PageContainer variant="agent">
        <JobDescriptionNote agentID={id} />
      </PageContainer>
      <AgentRecordPanel agentID={id} />
      {isAdmin(user) && (
        <SaveAsTemplate agentID={id} name={detail.data.spec.name} />
      )}
      <AgentEditor
        detail={detail.data}
        draftRecord={draft.data}
        {...options}
        readOnly={readOnly}
        onReload={onReload}
      />
      <AgentAutonomyPanel agentID={id} />
      <ReleaseCosts agentID={id} />
    </>
  );
}

/** Edit/read-only detail route. */
export function AgentEditPage({ id }: { id: string }) {
  const { user } = useAuth();
  const { options, error, onRetry } = useEditorOptions();
  if (!options) return <LoadState error={error} onRetry={onRetry} />;
  return <ExistingAgent key={id} id={id} options={options} user={user} />;
}
