import { createTheme, type MantineThemeOverride } from "@mantine/core";

import {
  antdScalars,
  darkColors,
  densitySizes,
  type Density,
} from "./antd-tokens";
import { colorTheme } from "./colors";

/** System font stack. Weights in product chrome stay 400 and 600. */
const adminFontStack = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`;

const { borderRadius, borderRadiusSM, borderRadiusLG, borderRadiusXS } =
  antdScalars;

/** Mantine font sizes and line heights for a density. */
function densityTypeScale(density: Density) {
  const size = densitySizes[density];
  return {
    fontSizes: {
      xs: `${size.fontSizeSM}px`,
      sm: `${size.fontSize}px`,
      md: `${size.fontSizeLG}px`,
      lg: `${size.fontSizeXL}px`,
      xl: `${size.fontSizeHeading3}px`,
    },
    lineHeights: {
      xs: String(size.lineHeightSM / size.fontSizeSM),
      sm: String(size.lineHeightBase / size.fontSize),
      md: String(size.lineHeightLG / size.fontSizeLG),
      lg: String(size.lineHeightXL / size.fontSizeXL),
      xl: String(size.lineHeightHeading3 / size.fontSizeHeading3),
    },
  };
}

/**
 * Theme values that change with density. `theme.other.antd` carries the
 * density's control heights to `cssVariablesResolver`.
 */
export function densityTheme(density: Density): MantineThemeOverride {
  const size = densitySizes[density];
  return {
    ...densityTypeScale(density),
    other: {
      density,
      antd: {
        ...antdScalars,
        ...size,
        lineHeight: size.lineHeightBase / size.fontSize,
      },
    },
  };
}

/**
 * Palettes, type and spacing from `antd-tokens.ts` (compact density).
 * Control heights are mapped to Mantine's component-local variables in `components.ts`.
 */
export const themeTokens = createTheme({
  ...colorTheme,
  defaultRadius: "md",
  focusRing: "auto",
  cursorType: "pointer",
  respectReducedMotion: true,
  fontFamily: adminFontStack,
  fontFamilyMonospace:
    '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, Courier, monospace',
  ...densityTypeScale("compact"),
  radius: {
    xs: `${borderRadiusXS}px`,
    sm: `${borderRadiusSM}px`,
    md: `${borderRadius}px`,
    lg: `${borderRadiusLG}px`,
    xl: "12px",
  },
  headings: {
    fontFamily: adminFontStack,
    fontWeight: "600",
    sizes: {
      /** Page title, 22/30. */
      h1: { fontSize: "1.375rem", lineHeight: "1.36" },
      /** Section title, 18/26. */
      h2: { fontSize: "1.125rem", lineHeight: "1.44" },
      h3: { fontSize: "1rem", lineHeight: "1.5" },
      h4: { fontSize: "0.875rem", lineHeight: "1.57" },
      h5: { fontSize: "0.875rem", lineHeight: "1.57" },
      h6: { fontSize: "0.75rem", lineHeight: "1.5" },
    },
  },
  shadows: {
    xs: antdScalars.boxShadowTertiary,
    sm: antdScalars.boxShadowTertiary,
    md: antdScalars.boxShadowSecondary,
    lg: antdScalars.boxShadowSecondary,
    xl: antdScalars.boxShadowCard,
  },
  other: {
    density: "compact",
    antd: antdScalars,
    antdDark: darkColors,
  },
  /** 4px grid: 4, 8, 12, 16 and 24px. */
  spacing: {
    xs: `${antdScalars.paddingXXS}px`,
    sm: `${antdScalars.paddingXS}px`,
    md: `${antdScalars.paddingSM}px`,
    lg: `${antdScalars.padding}px`,
    xl: `${antdScalars.paddingLG}px`,
  },
});
