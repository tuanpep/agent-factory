"use client";

import { MantineProvider } from "@mantine/core";
import { cssVariablesResolver, theme } from "@xone/ui/theme/theme";
import type { ReactNode } from "react";

export function ChatProviders({ children }: { children: ReactNode }) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="auto"
    >
      {children}
    </MantineProvider>
  );
}
