"use client";

import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { useAuth } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import { AgentEditor } from "./agent-editor";

const loadAgentSpecs = () => client.agent.specs();
const loadRegistry = () => client.registry.list();
const loadToolboxes = () => client.toolbox.list();
const loadProviders = () => client.provider.list();

type EditorOptions = {
  items: Registry.Summary[];
  agents: AgentSpec.Detail[];
  toolboxes: Toolbox.Summary[];
  providers: Provider.Info[];
};

function useEditorOptions(): {
  options?: EditorOptions;
  error?: string;
  onRetry: () => void;
} {
  const specs = useResource(Keys.agent.specs, loadAgentSpecs);
  const registry = useResource(Keys.registry.list(), loadRegistry);
  const toolboxes = useResource(Keys.toolbox.list, loadToolboxes);
  const providers = useResource(Keys.provider.list, loadProviders);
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
  if (!options) return <LoadState error={error} onRetry={onRetry} />;
  return <AgentEditor {...options} readOnly={false} />;
}

/** Create route: administrators only. */
export function AgentNewPage() {
  return (
    <AdminOnly>
      <NewAgentContent />
    </AdminOnly>
  );
}

function ExistingAgent({
  id,
  options,
  readOnly,
}: {
  id: string;
  options: EditorOptions;
  readOnly: boolean;
}) {
  const t = useTranslations("Agents");
  const loadDetail = useCallback(() => client.agent.get(id), [id]);
  const detail = useResource(Keys.agent.detail(id), loadDetail);

  if (!detail.data) {
    if (detail.error && isNotFound(detail.error)) {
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
    return (
      <LoadState
        error={detail.error ? errorMessage(detail.error) : undefined}
        onRetry={detail.reload}
      />
    );
  }
  return (
    <AgentEditor
      detail={detail.data}
      {...options}
      readOnly={readOnly}
      onReload={detail.reload}
    />
  );
}

/** Edit/read-only detail route. */
export function AgentEditPage({ id }: { id: string }) {
  const { user } = useAuth();
  const readOnly = !isAdmin(user);
  const { options, error, onRetry } = useEditorOptions();
  if (!options) return <LoadState error={error} onRetry={onRetry} />;
  return (
    <ExistingAgent key={id} id={id} options={options} readOnly={readOnly} />
  );
}
