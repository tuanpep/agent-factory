"use client";

import { Alert, Button, Divider, Stack } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";

/** Configured single sign-on buttons. Hidden when no provider is configured or the list fails to load. */
export function SsoProviders({
  navigate = (url: string) => window.location.assign(url),
  divider = true,
  next = "/",
}: {
  navigate?: (url: string) => void;
  divider?: boolean;
  /** Where to land after sign-in; the server checks it again. */
  next?: string;
}) {
  const t = useTranslations("Auth.sso");
  const [providers, setProviders] = useState<Auth.SsoProvider[]>([]);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    client.auth.ssoProviders().then(
      (list) => {
        if (live) setProviders(list);
      },
      () => {
        if (live) setProviders([]);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  async function start(provider: string) {
    setPending(provider);
    setFailed(false);
    try {
      const { authorizationUrl } = await client.auth.ssoStart({
        provider,
        ...(next === "/" ? {} : { next }),
      });
      navigate(authorizationUrl);
    } catch {
      setFailed(true);
      setPending(undefined);
    }
  }

  if (providers.length === 0) return null;

  return (
    <Stack gap="sm">
      {divider && <Divider label={t("divider")} labelPosition="center" />}
      {failed && <Alert color="red">{t("failed")}</Alert>}
      {providers.map((provider) => (
        <Button
          key={provider.id}
          type="button"
          variant="default"
          size="md"
          loading={pending === provider.id}
          disabled={pending !== undefined && pending !== provider.id}
          onClick={() => void start(provider.id)}
        >
          {t("button", { name: provider.name })}
        </Button>
      ))}
    </Stack>
  );
}
