"use client";

import { Alert, Stack } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { PageContainer } from "@/app/_components/page-container";
import { invalidateEvent } from "@/app/_lib/keys";
import { CreateUserCard } from "./create-user-card";
import { ResetPasswordModal } from "./reset-password-modal";
import { UsersTable } from "./users-table";

export function UsersPage() {
  const t = useTranslations("Users");
  const [notice, setNotice] = useState<string>();
  const [resetTarget, setResetTarget] = useState<Auth.User>();

  function handleCreated(name: string) {
    setNotice(t("notices.created", { name }));
    invalidateEvent("user.saved");
  }

  function handleUpdated(name: string) {
    setNotice(t("notices.updated", { name }));
    invalidateEvent("user.saved");
  }

  function handleReset(name: string) {
    setNotice(t("notices.passwordReset", { name }));
    invalidateEvent("user.saved");
  }

  function startReset(user: Auth.User) {
    setNotice(undefined);
    setResetTarget(user);
  }

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        {notice && (
          <Alert color="green" role="status">
            {notice}
          </Alert>
        )}
        <CreateUserCard
          onStart={() => setNotice(undefined)}
          onCreated={handleCreated}
        />
        <UsersTable
          onStart={() => setNotice(undefined)}
          onUpdated={handleUpdated}
          onResetRequest={startReset}
        />
      </Stack>
      {resetTarget && (
        <ResetPasswordModal
          key={resetTarget.id}
          user={resetTarget}
          onStart={() => setNotice(undefined)}
          onReset={handleReset}
          onClose={() => setResetTarget(undefined)}
        />
      )}
    </PageContainer>
  );
}
