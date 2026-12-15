"use client";

import { MantineProvider } from "@mantine/core";
import NextTopLoader from "nextjs-toploader";
import type { ReactNode } from "react";

import type { Density } from "../appearance/config";
import { ANTD_COLOR_PRIMARY } from "../theme/antd-tokens";
import { createAppTheme, cssVariablesResolver } from "../theme/theme";

/** Theme providers shared by the app and tests. */
export function BaseProviders({
  children,
  density = "compact",
}: {
  children: ReactNode;
  density?: Density;
}) {
  return (
    <MantineProvider
      theme={createAppTheme(density)}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="light"
    >
      {children}
    </MantineProvider>
  );
}

export function AppProviders({
  children,
  density,
}: {
  children: ReactNode;
  density: Density;
}) {
  return (
    <BaseProviders density={density}>
      <NextTopLoader
        color={ANTD_COLOR_PRIMARY}
        height={2}
        shadow={false}
        showSpinner={false}
        showForHashAnchor={false}
      />
      {children}
    </BaseProviders>
  );
}
