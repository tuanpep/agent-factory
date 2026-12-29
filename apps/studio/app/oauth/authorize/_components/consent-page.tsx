"use client";

import {
  Alert,
  Anchor,
  Button,
  Checkbox,
  List,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in";
import { AuthPage } from "@xone/ui/components/auth-page";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ReauthDialog } from "@/app/_components/auth/reauth-dialog";
import { loginPath } from "@/app/_lib/auth";
import { client, onReauthRequired } from "@/app/_lib/client";
import { errorMessage, statusOf } from "@/app/_lib/errors";
import { returnTarget } from "../_lib/return-target";

type Consent = Extract<OAuthSignIn.RequestResult, { status: "consent" }>;
type Faulty = Extract<OAuthSignIn.RequestResult, { status: "error" }>;

type View =
  | { kind: "loading" }
  | { kind: "consent"; request: Consent }
  | { kind: "faulty"; request: Faulty }
  | { kind: "leaving"; host: string }
  /** Nothing to do here but read why. None of these sends the browser anywhere. */
  | { kind: "refused"; message: string; detail?: string }
  | { kind: "enroll"; detail: string }
  | { kind: "failed"; detail: string };

/** The path of this very request. A backslash would be refused as a return path, so it is sent encoded. */
function currentRequest() {
  return `/oauth/authorize${window.location.search.replaceAll("\\", "%5C")}`;
}

/** Full navigations: the sign-in page starts clean, and the return address is another program. */
const browser = {
  signIn: (path: string) => window.location.replace(path),
  leave: (address: string) => window.location.assign(address),
};

/** Asks the signed-in person whether an app may act for them over MCP. The server checks the request. */
export function ConsentPage({ navigate = browser }) {
  const t = useTranslations("Consent");
  const tApp = useTranslations("App");
  const tCommon = useTranslations("Common");
  const [view, setView] = useState<View>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [approvals, setApprovals] = useState(false);
  const [pending, setPending] = useState<"approve" | "deny">();
  const [confirmIdentity, setConfirmIdentity] = useState(false);
  const stale = useRef(false);

  const signIn = useCallback(
    () => navigate.signIn(loginPath(currentRequest())),
    [navigate],
  );

  useEffect(
    () =>
      onReauthRequired(() => {
        stale.current = true;
      }),
    [],
  );

  useEffect(() => {
    let live = true;
    client.oauth.request({ query: window.location.search.slice(1) }).then(
      (request) => {
        if (!live) return;
        setView(
          request.status === "consent"
            ? { kind: "consent", request }
            : { kind: "faulty", request },
        );
      },
      (cause: unknown) => {
        if (!live) return;
        const status = statusOf(cause);
        const detail = errorMessage(cause);
        if (status === 401) return signIn();
        setView(
          status === 400
            ? { kind: "refused", message: "invalid", detail }
            : status === 404
              ? { kind: "refused", message: "unavailable" }
              : status === 403
                ? { kind: "enroll", detail }
                : { kind: "failed", detail },
        );
      },
    );
    return () => {
      live = false;
      // Next keeps a page it navigates away from. Coming back asks again, with nothing chosen.
      setView({ kind: "loading" });
      setApprovals(false);
      setConfirmIdentity(false);
    };
  }, [attempt, signIn]);

  function leave(redirectTo: string, host?: string) {
    const target = returnTarget(redirectTo, host);
    if (!target) return setView({ kind: "refused", message: "unsafe" });
    setView({ kind: "leaving", host: target.host });
    navigate.leave(target.href);
  }

  async function decide(request: Consent, approve: boolean) {
    setPending(approve ? "approve" : "deny");
    setConfirmIdentity(false);
    stale.current = false;
    try {
      const result = await client.oauth.decide(request.requestID, {
        approve,
        approvals: approve && approvals,
      });
      leave(result.redirectTo, request.redirectHost);
    } catch (cause) {
      const status = statusOf(cause);
      const detail = errorMessage(cause);
      // The request is still waiting: the person confirms who they are and chooses again.
      if (status === 401 && stale.current) return setConfirmIdentity(true);
      if (status === 401) return signIn();
      setView(
        status === 404
          ? { kind: "refused", message: "ended" }
          : status === 400
            ? { kind: "refused", message: "invalid", detail }
            : { kind: "failed", detail },
      );
    } finally {
      setPending(undefined);
    }
  }

  async function switchAccount() {
    await client.auth.logout().catch(() => undefined);
    signIn();
  }

  return (
    <AuthPage name={tApp("name")}>
      <ReauthDialog />
      <Stack gap="md" component="main" id="main-content" tabIndex={-1}>
        {view.kind === "loading" && <Loader aria-label={tCommon("loading")} />}

        {view.kind === "consent" && (
          <>
            <Title order={1} size="h3">
              {t("title")}
            </Title>
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                {t("unverifiedName")}
              </Text>
              <Text fw={600} dir="auto" style={{ overflowWrap: "anywhere" }}>
                <bdi>{view.request.client.name}</bdi>
              </Text>
            </Stack>
            <Fact
              label={t("describedBy")}
              value={view.request.client.host ?? t("addedByAdmin")}
            />
            <Fact label={t("returnsTo")} value={view.request.redirectHost} />
            {view.request.loopback && (
              <Alert color="yellow" title={t("loopback.title")}>
                {t("loopback.text")}
              </Alert>
            )}
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                {t("access.title")}
              </Text>
              <List size="sm" spacing={4}>
                <List.Item>{t("access.run")}</List.Item>
                <List.Item>{t("access.use")}</List.Item>
              </List>
              <Text size="sm" c="dimmed">
                {t("access.remove")}
              </Text>
            </Stack>
            <Stack gap={4}>
              <Text size="sm">
                {t("signedInAs", {
                  name: view.request.account.name,
                  email: view.request.account.email,
                })}
              </Text>
              <Anchor
                component="button"
                type="button"
                size="sm"
                w="fit-content"
                onClick={() => void switchAccount()}
              >
                {t("switchAccount")}
              </Anchor>
            </Stack>
            <Checkbox
              label={t("approvals.label")}
              description={t("approvals.hint")}
              checked={approvals}
              onChange={(event) => setApprovals(event.currentTarget.checked)}
              disabled={pending !== undefined}
            />
            {confirmIdentity && (
              <Alert color="yellow" role="alert" title={t("confirm.title")}>
                <Stack gap="xs">
                  <Text size="sm">{t("confirm.text")}</Text>
                  <Button
                    variant="default"
                    size="xs"
                    w="fit-content"
                    onClick={() => void switchAccount()}
                  >
                    {t("confirm.signInAgain")}
                  </Button>
                </Stack>
              </Alert>
            )}
            <SimpleGrid cols={2} spacing="sm">
              <Button
                variant="default"
                size="md"
                loading={pending === "deny"}
                disabled={pending === "approve"}
                onClick={() => void decide(view.request, false)}
              >
                {t("deny")}
              </Button>
              <Button
                variant="default"
                size="md"
                loading={pending === "approve"}
                disabled={pending === "deny"}
                onClick={() => void decide(view.request, true)}
              >
                {t("allow")}
              </Button>
            </SimpleGrid>
          </>
        )}

        {view.kind === "faulty" && (
          <>
            <Title order={1} size="h3">
              {t("faulty.title")}
            </Title>
            <Alert color="red" role="alert">
              <Stack gap={4}>
                <Text size="sm">{t(`faulty.${view.request.error}`)}</Text>
                <Text size="xs" style={{ overflowWrap: "anywhere" }}>
                  {view.request.errorDescription}
                </Text>
              </Stack>
            </Alert>
            {returnTarget(view.request.redirectTo) && (
              <Button
                variant="default"
                onClick={() => leave(view.request.redirectTo)}
              >
                {t("faulty.return", {
                  host: returnTarget(view.request.redirectTo)!.host,
                })}
              </Button>
            )}
          </>
        )}

        {view.kind === "leaving" && (
          <Text role="status">{t("leaving", { host: view.host })}</Text>
        )}

        {view.kind === "refused" && (
          <>
            <Title order={1} size="h3">
              {t(`refused.${view.message}.title`)}
            </Title>
            <Alert color="red" role="alert">
              <Stack gap={4}>
                <Text size="sm">{t(`refused.${view.message}.text`)}</Text>
                {view.detail && <Text size="xs">{view.detail}</Text>}
              </Stack>
            </Alert>
            <Anchor component={Link} href="/" size="sm">
              {t("home")}
            </Anchor>
          </>
        )}

        {view.kind === "enroll" && (
          <>
            <Title order={1} size="h3">
              {t("failed")}
            </Title>
            <Alert color="red" role="alert">
              {view.detail}
            </Alert>
            <Anchor component={Link} href="/security" size="sm">
              {t("accountSettings")}
            </Anchor>
          </>
        )}

        {view.kind === "failed" && (
          <>
            <Title order={1} size="h3">
              {t("failed")}
            </Title>
            <Alert color="red" role="alert">
              {view.detail}
            </Alert>
            <Button
              variant="default"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {tCommon("retry")}
            </Button>
          </>
        )}
      </Stack>
    </AuthPage>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        {value}
      </Text>
    </Stack>
  );
}
