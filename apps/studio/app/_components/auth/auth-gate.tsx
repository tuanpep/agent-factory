"use client";

import { Alert, Button, Center, Loader, Stack } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { client, onUnauthorized } from "../../_lib/client";
import { clearClientCache } from "../../_lib/use-request";
import { settleWorkspace } from "../../_lib/workspace-scope";
import { AuthProvider } from "./auth-context";
import { isUnauthorized, loginPath } from "../../_lib/auth";

type State =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; user: Auth.User };

function currentPath() {
  return typeof window === "undefined"
    ? ""
    : `${window.location.pathname}${window.location.search}`;
}

/** Requires a signed-in session before rendering the workspace. */
export function AuthGate({ children }: { children: ReactNode }) {
  const t = useTranslations("Auth");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    client.auth.me().then(
      (user) => {
        if (!live) return;
        settleWorkspace(user);
        setState({ status: "ready", user });
      },
      (cause: unknown) => {
        if (!live) return;
        if (isUnauthorized(cause)) {
          clearClientCache();
          router.replace(loginPath(currentPath()));
          return;
        }
        setState({
          status: "error",
          error: cause instanceof Error ? cause.message : String(cause),
        });
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, router]);

  useEffect(
    () =>
      onUnauthorized(() => {
        clearClientCache();
        const target = currentPath();
        setState({ status: "loading" });
        router.replace(loginPath(target));
      }),
    [router],
  );

  const logout = useCallback(async () => {
    clearClientCache();
    await client.auth.logout().catch(() => undefined);
    setState({ status: "loading" });
    router.replace("/login");
  }, [router]);

  const refresh = useCallback(async () => {
    const user = await client.auth.me().catch(() => undefined);
    if (!user) return;
    settleWorkspace(user);
    setState({ status: "ready", user });
  }, []);

  const session = useMemo(
    () =>
      state.status === "ready"
        ? { user: state.user, logout, refresh }
        : undefined,
    [logout, refresh, state],
  );

  if (state.status === "loading") {
    return (
      <Center mih="100vh">
        <Loader aria-label={tCommon("loading")} />
      </Center>
    );
  }
  if (state.status === "error") {
    return (
      <Center mih="100vh" px="md">
        <Stack maw={420} gap="sm">
          <Alert color="red" title={t("sessionFailed")}>
            {state.error}
          </Alert>
          <Button
            variant="default"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("retry")}
          </Button>
        </Stack>
      </Center>
    );
  }
  if (!session) return null;
  return <AuthProvider value={session}>{children}</AuthProvider>;
}
