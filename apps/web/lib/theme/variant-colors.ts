import {
  defaultVariantColorsResolver,
  getContrastColor,
  parseThemeColor,
  rem,
  rgba,
  type MantineTheme,
  type VariantColorsResolver,
} from "@mantine/core";

import {
  antdColorVarName,
  antdPaletteRoles,
  antdScalars,
  darkColors,
  isAntdPaletteName,
  paletteDarkTextColor,
  paletteDarkTintTextColor,
  paletteTextColor,
  type AntdPaletteName,
  type AntdScalars,
  type SchemeColorKey,
  type SchemeColors,
} from "./antd-tokens";

export type ColorScheme = "light" | "dark";

const transparentBorder = `${rem(1)} solid transparent`;

/** Light colors and density sizes; `theme.other.antd` overrides the defaults. */
export const readAntdScalars = (theme: {
  other?: { antd?: AntdScalars };
}): AntdScalars => theme.other?.antd ?? antdScalars;

export const readSchemeColors = (
  theme: { other?: { antd?: AntdScalars; antdDark?: SchemeColors } },
  scheme: ColorScheme,
): SchemeColors =>
  scheme === "dark"
    ? (theme.other?.antdDark ?? darkColors)
    : readAntdScalars(theme);

const paletteVar = (name: string, role: string) =>
  `var(--mantine-color-${name}-${role})`;

/**
 * Per-scheme palette variables read by Mantine and by
 * `antdVariantColorResolver`. Filled colors are shared; light fills, text and
 * outlines change so they stay readable on each surface.
 */
const paletteVariables = (
  theme: MantineTheme,
  scheme: ColorScheme,
  colors: SchemeColors,
) => {
  const variables: Record<string, string> = {};

  for (const name of Object.keys(antdPaletteRoles) as AntdPaletteName[]) {
    const palette = theme.colors[name];
    const role = antdPaletteRoles[name];
    if (!palette) {
      continue;
    }
    const filled = palette[role.filled] ?? "";
    const text =
      scheme === "dark"
        ? paletteDarkTextColor(name, colors)
        : paletteTextColor(name, colors);

    variables[`--mantine-color-${name}-filled`] = filled;
    variables[`--mantine-color-${name}-filled-hover`] =
      palette[role.filled + 1] ?? "";
    variables[`--mantine-color-${name}-text`] = text;
    variables[`--mantine-color-${name}-light-color`] =
      scheme === "dark" ? paletteDarkTintTextColor(name, colors) : text;
    variables[`--mantine-color-${name}-outline`] = text;

    if (scheme === "dark") {
      variables[`--mantine-color-${name}-light`] = rgba(filled, 0.16);
      variables[`--mantine-color-${name}-light-hover`] = rgba(filled, 0.24);
      variables[`--mantine-color-${name}-outline-hover`] = rgba(filled, 0.16);
    } else {
      variables[`--mantine-color-${name}-light`] = palette[0] ?? "";
      variables[`--mantine-color-${name}-light-hover`] = palette[1] ?? "";
      variables[`--mantine-color-${name}-outline-hover`] = palette[0] ?? "";
    }
  }

  return variables;
};

/** `--antd-*` color variables plus Mantine's base surface and text colors. */
export const antdSchemeVariables = (
  theme: MantineTheme,
  scheme: ColorScheme,
) => {
  const colors = readSchemeColors(theme, scheme);
  const variables: Record<string, string> = {};

  for (const key of Object.keys(darkColors) as SchemeColorKey[]) {
    variables[antdColorVarName(key)] = colors[key];
  }

  return {
    ...variables,
    "--mantine-color-body": colors.colorBgContainer,
    "--mantine-color-text": colors.colorText,
    "--mantine-color-bright": colors.colorText,
    "--mantine-color-dimmed": colors.colorTextTertiary,
    "--mantine-color-anchor": colors.colorLink,
    "--mantine-color-placeholder": colors.colorTextPlaceholder,
    "--mantine-color-default": colors.colorBgContainer,
    "--mantine-color-default-hover": colors.controlItemBgHover,
    "--mantine-color-default-color": colors.colorText,
    "--mantine-color-default-border": colors.colorBorder,
    "--mantine-color-disabled": colors.colorBgContainerDisabled,
    "--mantine-color-disabled-border": colors.colorBorderDisabled,
    "--mantine-color-disabled-color": colors.colorTextDisabled,
    "--mantine-color-error": colors.colorError,
    "--mantine-color-success": colors.colorSuccess,
    "--mantine-shadow-xs": colors.boxShadowTertiary,
    "--mantine-shadow-sm": colors.boxShadowTertiary,
    "--mantine-shadow-md": colors.boxShadowSecondary,
    "--mantine-shadow-lg": colors.boxShadowSecondary,
    "--mantine-shadow-xl": colors.boxShadowCard,
    ...paletteVariables(theme, scheme, colors),
  };
};

/**
 * Filled, light, outline, and subtle colors read the per-scheme palette
 * variables; filled controls darken on hover. Outline uses the text step so
 * bright ramps stay readable. Other variants stay on Mantine's resolver.
 */
export const antdVariantColorResolver: VariantColorsResolver = (input) => {
  const parsed = parseThemeColor({
    color: input.color || input.theme.primaryColor,
    theme: input.theme,
  });

  if (
    !parsed.isThemeColor ||
    parsed.shade !== undefined ||
    !isAntdPaletteName(parsed.color)
  ) {
    return defaultVariantColorsResolver(input);
  }

  const name = parsed.color;
  const filled = input.theme.colors[name]?.[antdPaletteRoles[name].filled];
  if (!filled) {
    return defaultVariantColorsResolver(input);
  }

  const text = paletteVar(name, "light-color");

  if (input.variant === "filled") {
    return {
      background: paletteVar(name, "filled"),
      hover: paletteVar(name, "filled-hover"),
      color: getContrastColor({
        color: filled,
        theme: input.theme,
        autoContrast: input.autoContrast,
      }),
      border: transparentBorder,
    };
  }

  if (input.variant === "light") {
    return {
      background: paletteVar(name, "light"),
      hover: paletteVar(name, "light-hover"),
      color: text,
      border: transparentBorder,
    };
  }

  if (input.variant === "outline") {
    return {
      background: "transparent",
      hover: paletteVar(name, "outline-hover"),
      color: paletteVar(name, "outline"),
      border: `${rem(1)} solid ${paletteVar(name, "outline")}`,
    };
  }

  if (input.variant === "subtle") {
    return {
      background: "transparent",
      hover: paletteVar(name, "light-hover"),
      color: text,
      border: transparentBorder,
    };
  }

  if (input.variant === "transparent") {
    return {
      background: "transparent",
      hover: "transparent",
      color: text,
      border: transparentBorder,
    };
  }

  return defaultVariantColorsResolver(input);
};
