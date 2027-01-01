"use client";

import { Alert, Anchor, Stack, Text, Title } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { canAuthor, mayBuild, memberships } from "@/app/_lib/workspace-scope";
import { useAuth } from "./auth-context";

/** Renders creation pages for those who may author in the current workspace. */
export function AuthorOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return canAuthor(user) ? (
    <>{children}</>
  ) : (
    <Refusal builder={memberships(user).length > 0} />
  );
}

/** Renders admin pages only for an admin; others get a clear server-enforced refusal. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user.role === "admin") return <>{children}</>;
  return <Refusal builder={false} />;
}

/** Renders the approval queue for an admin or a person with the approver duty. */
export function ApproverOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user.role === "admin" || user.approver === true) return <>{children}</>;
  return <Refusal builder={false} />;
}

function Refusal({ builder }: { builder: boolean }) {
  const t = useTranslations("Auth");
  return (
    <Stack gap="md" maw={520} mx="auto">
      <Alert
        color="red"
        title={
          <Title order={1} fz="inherit" lh="inherit">
            {t(builder ? "builderOnly" : "adminOnly")}
          </Title>
        }
      >
        <Stack gap="xs">
          <Text size="sm">
            {t(builder ? "builderOnlyHint" : "adminOnlyHint")}
          </Text>
          <Anchor component={Link} href="/" size="sm">
            {t("backHome")}
          </Anchor>
        </Stack>
      </Alert>
    </Stack>
  );
}

/** Renders pages for what any member could build before workspaces; only viewers of an isolated workspace are out. */
export function BuilderOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return mayBuild(user) ? <>{children}</> : <Refusal builder />;
}

/** Replaces the usual read-only explanation when the workspace role is what stands in the way. */
export function useReadOnlyHint(
  user: Pick<Auth.User, "role">,
  usual: string,
): string {
  const t = useTranslations("Auth");
  return mayBuild(user) ? usual : t("viewerHint");
}
