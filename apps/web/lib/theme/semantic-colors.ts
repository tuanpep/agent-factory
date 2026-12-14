import type { MantineColor, MantineTheme } from "@mantine/core";

import { isAntdPaletteName } from "./antd-tokens";

const SHADED_PALETTE = /^([a-z]+)\.(\d+)$/;

/**
 * Readable text for a palette name, such as `c="cyan"`. Mantine maps bare
 * palette names to the filled shade; this reads the per-scheme text variable.
 */
export const semanticTextColor = (
  color: MantineColor | string,
  theme?: MantineTheme,
): string | undefined => {
  const key = String(color);
  if (isAntdPaletteName(key)) {
    return `var(--mantine-color-${key}-text)`;
  }
  const shaded = SHADED_PALETTE.exec(key);
  if (shaded && theme) {
    const palette = shaded[1] ?? "";
    const index = Number(shaded[2]);
    return theme.colors[palette]?.[index];
  }
  if (key.startsWith("#")) {
    return key;
  }
  return undefined;
};

export const semanticTextStyle = (
  color: unknown,
  theme: MantineTheme,
): { root: { color: string } } | Record<string, never> => {
  if (typeof color !== "string") {
    return {};
  }
  const value = semanticTextColor(color, theme);
  if (!value) {
    return {};
  }
  return { root: { color: value } };
};
