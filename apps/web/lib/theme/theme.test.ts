import { DEFAULT_THEME, mergeMantineTheme } from "@mantine/core";
import { describe, expect, test } from "vitest";

import {
  ANTD_COLOR_ERROR,
  ANTD_COLOR_PRIMARY,
  ANTD_COLOR_SUCCESS,
  ANTD_PRIMARY_SHADE,
  antdColorVars,
  antdPaletteRoles,
  antdPalettes,
  antdScalars,
  antdSizeVars,
  darkColors,
  lightColors,
} from "./antd-tokens";
import { createAppTheme, cssVariablesResolver, theme } from "./theme";
import type { ColorScheme } from "./variant-colors";

const resolved = mergeMantineTheme(DEFAULT_THEME, theme);
const variables = cssVariablesResolver(resolved);

/** Replaces `var(--x)` with the value the scheme assigns, recursively. */
const resolveVar = (value: string, scheme: ColorScheme): string => {
  const map: Record<string, string> = {
    "--mantine-color-white": "#ffffff",
    "--mantine-color-black": "#000000",
    "--mantine-scale": "1",
    ...variables.variables,
    ...variables[scheme],
  };
  const next = value.replace(
    /var\((--[\w-]+)\)/g,
    (match, name: string) => map[name] ?? match,
  );
  if (next !== value) {
    return resolveVar(next, scheme);
  }
  expect(value).not.toContain("var(");
  return value;
};

type Rgba = [number, number, number, number];

const parseColor = (color: string): Rgba => {
  if (color.startsWith("#")) {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) =>
      parseInt(color.slice(i, i + 2), 16),
    );
    return [r, g, b, 1];
  }
  const [r = 0, g = 0, b = 0, a = 1] = (color.match(/[\d.]+/g) ?? []).map(
    Number,
  );
  return [r, g, b, a];
};

/** Paints a translucent color over an opaque surface. */
const composite = (color: string, surface: string): Rgba => {
  const [r, g, b, a] = parseColor(color);
  const [sr, sg, sb] = parseColor(surface);
  return [r * a + sr * (1 - a), g * a + sg * (1 - a), b * a + sb * (1 - a), 1];
};

const luminance = ([r, g, b]: Rgba) => {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};

const contrast = (text: string, background: string, surface: string) => {
  const bg = composite(background, surface);
  const fg = composite(text, `rgb(${bg.slice(0, 3).join(", ")})`);
  const [hi = 0, lo = 0] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("uses compact AI-console tokens", () => {
  expect(resolved.primaryColor).toBe("blue");
  expect(resolved.primaryShade).toBe(ANTD_PRIMARY_SHADE);
  expect(resolved.defaultRadius).toBe("md");
  expect(resolved.autoContrast).toBe(true);
  expect(resolved.fontFamily).toContain("-apple-system");
  expect(resolved.colors.blue[ANTD_PRIMARY_SHADE]).toBe(ANTD_COLOR_PRIMARY);
  expect(resolved.colors.green).toContain(ANTD_COLOR_SUCCESS);
  expect(resolved.colors.red).toContain(ANTD_COLOR_ERROR);
  expect(resolved.colors.dark[8]).toBe(darkColors.colorBgContainer);
  expect(resolved.fontSizes.sm).toBe("14px");
  expect(resolved.fontSizes.lg).toBe(`${antdScalars.fontSizeXL}px`);
  expect(resolved.radius.md).toBe(`${antdScalars.borderRadius}px`);
  expect(resolved.respectReducedMotion).toBe(true);
  expect(theme.components?.Input?.defaultProps?.size).toBe("sm");
  expect(theme.components?.Button?.defaultProps?.variant).toBe("default");
});

test("maps popup chrome to Ant elevation", () => {
  expect(theme.components?.Menu?.defaultProps).toMatchObject({
    shadow: "md",
    radius: "lg",
    zIndex: 1400,
  });

  // Select-like inputs inherit Combobox defaults and add the panel styles.
  expect(theme.components?.Combobox?.defaultProps).toMatchObject({
    withinPortal: true,
    shadow: "md",
    radius: "lg",
  });

  const selectStyles = theme.components?.Select?.styles as
    { dropdown?: { border?: string } } | undefined;

  expect(selectStyles?.dropdown?.border).toContain(
    antdColorVars.colorBorderSecondary,
  );

  // HoverCard styles under its own selector, so it needs the panel chrome too.
  expect(theme.components?.HoverCard?.styles).toEqual(
    theme.components?.Popover?.styles,
  );
});

test("uses the mask color behind modals and drawers", () => {
  for (const name of ["Modal", "Drawer"] as const) {
    const defaults = theme.components?.[name]?.defaultProps as
      | { overlayProps?: { color?: string; backgroundOpacity?: number } }
      | undefined;

    expect(defaults?.overlayProps).toMatchObject({
      color: antdColorVars.colorBgMask,
      backgroundOpacity: 1,
    });
  }
  expect(resolveVar(antdColorVars.colorBgMask, "light")).toBe(
    lightColors.colorBgMask,
  );
});

test("styles line tabs and table headers like Ant", () => {
  expect(theme.components?.Tabs?.defaultProps).toMatchObject({
    variant: "default",
    radius: 0,
    color: "blue",
  });

  const tableStyles = theme.components?.Table?.styles as
    { th?: { fontWeight?: number; fontSize?: string } } | undefined;

  expect(tableStyles?.th?.fontWeight).toBe(600);
  expect(tableStyles?.th?.fontSize).toBe(antdSizeVars.fontSize);

  expect(variables.variables["--antd-tab-gap"]).toBe("16px");
  expect(resolveVar("var(--antd-tab-color)", "light")).toBe(
    lightColors.colorTextSecondary,
  );
  expect(resolveVar("var(--antd-tab-ink)", "light")).toBe(ANTD_COLOR_PRIMARY);
  expect(variables.variables["--antd-tab-ink-height"]).toBe("3px");
});

describe.each(["light", "dark"] as const)("%s scheme", (scheme) => {
  const colors = scheme === "dark" ? darkColors : lightColors;

  test("sets surface, text and disabled colors", () => {
    const map = variables[scheme];

    expect(map["--mantine-color-body"]).toBe(colors.colorBgContainer);
    expect(map["--mantine-color-text"]).toBe(colors.colorText);
    expect(map["--mantine-color-anchor"]).toBe(colors.colorLink);
    expect(map["--mantine-color-default-border"]).toBe(colors.colorBorder);
    expect(map["--mantine-color-error"]).toBe(colors.colorError);
    expect(map["--mantine-color-disabled"]).toBe(
      colors.colorBgContainerDisabled,
    );
    expect(map["--mantine-color-disabled-color"]).toBe(
      colors.colorTextDisabled,
    );
    expect(map["--antd-color-bg-container"]).toBe(colors.colorBgContainer);
    expect(map["--mantine-shadow-md"]).toBe(colors.boxShadowSecondary);
  });

  test("keeps body and secondary text at 4.5:1 or more", () => {
    const body = colors.colorBgContainer;
    for (const text of [colors.colorText, colors.colorTextSecondary]) {
      expect(contrast(text, body, body)).toBeGreaterThan(4.5);
    }
    expect(contrast(colors.colorLink, body, body)).toBeGreaterThan(4.5);
    expect(contrast(colors.colorError, body, body)).toBeGreaterThan(4.5);
  });

  test.each(Object.keys(antdPaletteRoles))(
    "keeps %s variant labels at 4.5:1 or more",
    (color) => {
      const body = colors.colorBgContainer;
      const resolve = (variant: string) => {
        const result = resolved.variantColorResolver({
          color,
          theme: resolved,
          variant,
        });
        return {
          background: resolveVar(result.background, scheme),
          color: resolveVar(result.color, scheme),
          border: resolveVar(result.border, scheme),
        };
      };

      const filled = resolve("filled");
      expect(contrast(filled.color, filled.background, body)).toBeGreaterThan(
        4.5,
      );

      const light = resolve("light");
      expect(contrast(light.color, light.background, body)).toBeGreaterThan(
        4.5,
      );

      const outline = resolve("outline");
      expect(contrast(outline.color, body, body)).toBeGreaterThan(4.5);
      expect(outline.border).toContain(outline.color);

      expect(
        contrast(
          resolveVar(`var(--mantine-color-${color}-text)`, scheme),
          body,
          body,
        ),
      ).toBeGreaterThan(4.5);
    },
  );
});

test("links follow the scheme's anchor color", () => {
  const defaults = theme.components?.Anchor?.defaultProps as
    { c?: string } | undefined;

  expect(defaults?.c).toBeUndefined();
  for (const scheme of ["light", "dark"] as const) {
    const colors = scheme === "dark" ? darkColors : lightColors;
    expect(
      contrast(
        colors.colorLink,
        colors.colorBgContainer,
        colors.colorBgContainer,
      ),
    ).toBeGreaterThanOrEqual(7);
  }
});

test("resolves filled variants to palette steps", () => {
  const primary = resolved.variantColorResolver({
    color: "blue",
    theme: resolved,
    variant: "filled",
  });

  expect(resolveVar(primary.background, "light")).toBe(ANTD_COLOR_PRIMARY);
  expect(resolveVar(primary.hover, "light")).toBe(antdPalettes.blue[6]);
  expect(resolveVar(primary.background, "dark")).toBe(ANTD_COLOR_PRIMARY);
});

test("reads light colors from theme.other", () => {
  const custom = cssVariablesResolver({
    ...resolved,
    other: {
      ...resolved.other,
      antd: { ...antdScalars, colorBgContainer: "#eeeeee" },
    },
  });

  expect(custom.light["--mantine-color-body"]).toBe("#eeeeee");
});

test("keeps input padding in error and success states", () => {
  const styles = theme.components?.Input?.styles as (
    theme: unknown,
    props: Record<string, unknown>,
  ) => { wrapper: Record<string, string> };

  const padding = (props: Record<string, unknown>) =>
    styles(resolved, props).wrapper["--input-padding"];

  expect(padding({})).toBe("7px");
  expect(padding({ error: true })).toBe("7px");
  expect(padding({ success: true })).toBe("7px");
  expect(padding({ variant: "filled" })).toBe("7px");
  expect(padding({ variant: "unstyled" })).toBeUndefined();
  expect(styles(resolved, { error: true }).wrapper["--input-bd"]).toBe(
    undefined,
  );
});

describe("density", () => {
  test.each([
    ["compact", "14px", "32px", "24px"],
    ["comfortable", "15px", "36px", "28px"],
  ] as const)(
    "%s sets type and control sizes",
    (density, font, control, sm) => {
      const densityTheme = mergeMantineTheme(
        DEFAULT_THEME,
        createAppTheme(density),
      );
      const vars = cssVariablesResolver(densityTheme).variables;

      expect(densityTheme.fontSizes.sm).toBe(font);
      expect(vars["--antd-control-height"]).toBe(control);
      expect(vars["--antd-control-height-sm"]).toBe(sm);
    },
  );

  test("sizes segmented items from the control height", () => {
    const vars = theme.components?.SegmentedControl?.vars as (
      theme: unknown,
      props: Record<string, unknown>,
    ) => { root: Record<string, string> };

    expect(vars(resolved, {}).root["--sc-padding-sm"]).toBe(
      "calc((var(--antd-control-height) - 24px) / 2) 10px",
    );
  });

  test("keeps component overrides on size variables", () => {
    const comfortable = mergeMantineTheme(
      DEFAULT_THEME,
      createAppTheme("comfortable"),
    );

    expect(comfortable.components.Table?.styles).toEqual(
      resolved.components.Table?.styles,
    );
    expect(comfortable.other.density).toBe("comfortable");
    expect(resolved.other.density).toBe("compact");
  });
});
