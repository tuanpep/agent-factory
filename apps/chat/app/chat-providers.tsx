"use client";

import {
  createTheme,
  MantineProvider,
  mergeThemeOverrides,
} from "@mantine/core";
import { colorTheme, colorVariablesResolver } from "@xone/ui/theme/colors";
import type { ReactNode } from "react";

const theme = mergeThemeOverrides(
  colorTheme,
  createTheme({
    defaultRadius: "md",
    fontFamily: "system-ui, sans-serif",
    respectReducedMotion: true,
  }),
);

export function ChatProviders({ children }: { children: ReactNode }) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={colorVariablesResolver}
      defaultColorScheme="auto"
    >
      {children}
    </MantineProvider>
  );
}
