"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";

import { AuthorOnly } from "@/app/_components/auth/admin-only";
import { useAuth } from "@/app/_components/auth/auth-context";
import { EmptyState } from "@/app/_components/empty-state";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound } from "@/app/_lib/errors";
import { canMaintainItem } from "@/app/_lib/maintainers";
import { useResource } from "@/app/_lib/use-request";
import { parseRegistryNewKind } from "../_lib/list-query";
import { RegistryEditor } from "./registry-editor";

function NewItemContent() {
  const searchParams = useSearchParams();
  const kind = parseRegistryNewKind(
    new URLSearchParams(searchParams.toString()),
  );
  return <RegistryEditor key={kind} kind={kind} readOnly={false} />;
}

/** Create route: admins and workspace builders only; `?kind=` picks the item kind. */
export function RegistryNewPage() {
  return (
    <AuthorOnly>
      <NewItemContent />
    </AuthorOnly>
  );
}

function ExistingItem({ id }: { id: string }) {
  const t = useTranslations("Registry");
  const loadItem = useCallback(() => client.registry.get(id), [id]);
  const item = useResource(`registry.item:${id}`, loadItem);
  const loadUsage = useCallback(() => client.registry.usage(id), [id]);
  const usage = useResource(`registry.usage:${id}`, loadUsage);
  const { user } = useAuth();
  const readOnly = !canMaintainItem(user, item.data?.maintainers);

  if (item.data === undefined) {
    if (item.error !== undefined && isNotFound(item.error)) {
      return (
        <PageContainer variant="registry">
          <EmptyState
            tone="notFound"
            title={t("notFoundTitle")}
            description={t("notFoundDescription")}
            action={{ label: t("backToList"), href: "/registry" }}
          />
        </PageContainer>
      );
    }
    return (
      <PageContainer variant="registry">
        <LoadState
          error={
            item.error === undefined ? undefined : errorMessage(item.error)
          }
          onRetry={item.reload}
        />
      </PageContainer>
    );
  }

  return (
    <RegistryEditor
      key={id}
      detail={item.data}
      usage={usage.data}
      usageError={
        usage.error === undefined ? undefined : errorMessage(usage.error)
      }
      onUsageRetry={usage.reload}
      readOnly={readOnly}
      onReload={() => {
        item.reload();
        usage.reload();
      }}
    />
  );
}

/** Edit/read-only detail route for any registry kind. */
export function RegistryEditPage({ id }: { id: string }) {
  return <ExistingItem key={id} id={id} />;
}
