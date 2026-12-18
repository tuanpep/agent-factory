"use client";

import { Box } from "@mantine/core";
import type { ReactNode } from "react";

/** Capped widths shared by every Studio editor and form. */
export const PAGE_WIDTHS = {
  full: undefined,
  agent: 880,
  registry: 880,
  toolbox: 1040,
  form: 760,
  ceiling: 640,
} as const;

export type PageWidth = keyof typeof PAGE_WIDTHS;

/** Page frame: full content area for lists, capped readable width for editors. */
export function PageContainer({
  variant = "full",
  children,
}: {
  variant?: PageWidth;
  children: ReactNode;
}) {
  const maxWidth = PAGE_WIDTHS[variant];
  return (
    <Box
      w="100%"
      data-page-width={variant}
      style={maxWidth ? { maxWidth, marginInline: "auto" } : undefined}
    >
      {children}
    </Box>
  );
}
