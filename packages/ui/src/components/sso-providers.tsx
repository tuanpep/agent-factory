"use client";

import { Alert, Button, Divider, Stack, type MantineSize } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  ProviderIcon,
  providerLabel,
  type ProviderType,
} from "./provider-icon";
import classes from "./sso-providers.module.css";

export type SignInProvider = { id: string; name: string; type?: ProviderType };

/** Calls the site supplies, so this component never calls the API itself. */
export type SignInSource = {
  providers: () => Promise<SignInProvider[]>;
  start: (input: {
    provider: string;
    next?: string;
  }) => Promise<{ authorizationUrl: string }>;
};

/** Configured single sign-on buttons. Hidden when no provider is configured or the list fails to load. */
export function SsoProviders({
  source,
  navigate = (url: string) => window.location.assign(url),
  next = "/",
  divider = true,
  size,
  gap = "md",
}: {
  /** Must be stable between renders: the list is loaded again when it changes. */
  source: SignInSource;
  navigate?: (url: string) => void;
  /** Where to land after sign-in; the server checks it again. */
  next?: string;
  divider?: boolean;
  size?: MantineSize;
  gap?: MantineSize;
}) {
  const t = useTranslations("SsoProviders");
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const [pending, setPending] = useState<string>();
  const [failed, setFailed] = useState(false);
  const { providers: load } = source;

  useEffect(() => {
    let live = true;
    load().then(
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
  }, [load]);

  async function start(provider: string) {
    setPending(provider);
    setFailed(false);
    try {
      const { authorizationUrl } = await source.start({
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
    <Stack gap={gap}>
      {divider && <Divider label={t("divider")} labelPosition="center" />}
      {failed && <Alert color="red">{t("failed")}</Alert>}
      {providers.map((provider) => (
        <Button
          key={provider.id}
          type="button"
          variant="default"
          size={size}
          className={provider.type === "google" ? classes.google : undefined}
          leftSection={
            provider.type && provider.type !== "oidc" ? (
              <ProviderIcon type={provider.type} />
            ) : undefined
          }
          loading={pending === provider.id}
          disabled={pending !== undefined && pending !== provider.id}
          onClick={() => void start(provider.id)}
        >
          {t("button", { name: providerLabel(provider) })}
        </Button>
      ))}
    </Stack>
  );
}
