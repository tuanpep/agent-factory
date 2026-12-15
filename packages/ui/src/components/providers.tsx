"use client";

import { MantineProvider } from "@mantine/core";
import NextTopLoader from "nextjs-toploader";
import type { ReactNode } from "react";

import { ANTD_COLOR_PRIMARY } from "../theme/antd-tokens";
import { cssVariablesResolver, theme } from "../theme/theme";

/** Theme providers shared by the app and tests. */
export function BaseProviders({ children }: { children: ReactNode }) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="light"
    >
      {children}
    </MantineProvider>
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <BaseProviders>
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
