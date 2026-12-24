"use client";

import { Box, Group } from "@mantine/core";
import type { ReactNode } from "react";

import classes from "./sticky-actions.module.css";

/** Footer action row that stays visible while scrolling a long editor. */
export function StickyActionBar({ children }: { children: ReactNode }) {
  return (
    <Box className={classes.bar} component="footer">
      <Group gap="sm" wrap="wrap" justify="space-between" align="center">
        {children}
      </Group>
    </Box>
  );
}
