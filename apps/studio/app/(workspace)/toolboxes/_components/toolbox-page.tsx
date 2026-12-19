"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";

import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound } from "@/app/_lib/errors";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import { ToolboxEditor } from "./editor/toolbox-editor";

function EditToolbox({ id }: { id: string }) {
  const t = useTranslations("Toolboxes");
  const load = useCallback(() => client.toolbox.get(id), [id]);
  const resource = useResource(Keys.toolbox.detail(id), load);

  if (resource.data !== undefined) {
    return <ToolboxEditor key={id} detail={resource.data} />;
  }
  if (resource.error !== undefined && isNotFound(resource.error)) {
    return (
      <PageContainer variant="toolbox">
        <EmptyState
          tone="notFound"
          title={t("notFound.title")}
          description={t("notFound.description")}
          action={{ label: t("notFound.back"), href: "/toolboxes" }}
        />
      </PageContainer>
    );
  }
  return (
    <PageContainer variant="toolbox">
      <LoadState
        error={
          resource.error === undefined
            ? undefined
            : errorMessage(resource.error)
        }
        onRetry={resource.reload}
      />
    </PageContainer>
  );
}

/** Loads an existing toolbox or renders the blank editor for a new draft. */
export function ToolboxPage({ id }: { id?: string }) {
  if (id !== undefined) return <EditToolbox key={id} id={id} />;
  return <ToolboxEditor />;
}
