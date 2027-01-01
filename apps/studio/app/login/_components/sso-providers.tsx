"use client";

import { Alert, Button, Divider, Stack } from "@mantine/core";
import { IconBrandGithub, IconBrandGoogle } from "@tabler/icons-react";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { client } from "@/app/_lib/client";

const brandOrder = { google: 0, github: 1 } as const;

function rank(provider: Auth.SsoProvider) {
  return provider.brand ? brandOrder[provider.brand] : 2;
}

/** Configured single sign-on buttons. Hidden when no provider is configured or the list fails to load. */
export function SsoProviders({
  navigate = (url: string) => window.location.assign(url),
  divider = true,
  next,
}: {
  navigate?: (url: string) => void;
  divider?: boolean;
  /** Where the person was going, kept by the server while they are at the provider. */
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
        if (live)
          setProviders(
            [...list].sort((left, right) => rank(left) - rank(right)),
          );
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
        next,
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
          leftSection={
            provider.brand === "google" ? (
              <IconBrandGoogle size={18} aria-hidden />
            ) : provider.brand === "github" ? (
              <IconBrandGithub size={18} aria-hidden />
            ) : undefined
          }
          loading={pending === provider.id}
          disabled={pending !== undefined && pending !== provider.id}
          onClick={() => void start(provider.id)}
        >
          {provider.brand === "google"
            ? t("google")
            : provider.brand === "github"
              ? t("github")
              : t("button", { name: provider.name })}
        </Button>
      ))}
    </Stack>
  );
}
