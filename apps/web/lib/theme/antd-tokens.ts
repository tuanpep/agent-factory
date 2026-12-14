/**
 * Design tokens for the AI console. Ant Design token names (MIT) on Mantine,
 * with this project's own values: colors generated in `palette.ts` from the
 * brand seed, a 6px radius, a 4px spacing grid, and compact (14px text, 32px
 * controls) or comfortable (15px text, 36px controls) density. Line heights
 * are generous (about 1.6 for body text) so long agent output stays easy to read.
 */
import {
  BRAND_SEED,
  composite,
  DARK_SURFACE,
  generatedPalettes,
  neutralDark,
  neutralLight,
  paletteRoles,
  withAlpha,
  type PaletteName,
} from "./palette";

/** Palette index of each seed color. */
export const ANTD_PRIMARY_SHADE = 5;

export const antdPalettes = generatedPalettes;
export type AntdPaletteName = PaletteName;

/**
 * Filled, light-text and dark-text indexes per palette, picked by contrast
 * (see `paletteRoles`). Hover is one step darker than filled; active is two.
 */
export const antdPaletteRoles = Object.fromEntries(
  Object.entries(antdPalettes).map(([name, palette]) => [
    name,
    paletteRoles(palette),
  ]),
) as Record<AntdPaletteName, ReturnType<typeof paletteRoles>>;

const shade = (name: AntdPaletteName, index: number) =>
  antdPalettes[name][index] ?? BRAND_SEED;
const role = (
  name: AntdPaletteName,
  key: "filled" | "text" | "darkText" | "darkTintText",
) => shade(name, antdPaletteRoles[name][key]);

export const ANTD_COLOR_PRIMARY = BRAND_SEED;
/** Success, error and warning text on the light surface. */
export const ANTD_COLOR_SUCCESS = role("green", "text");
export const ANTD_COLOR_ERROR = role("red", "text");
export const ANTD_COLOR_WARNING = role("orange", "text");

const n = (index: number) => neutralLight[index] ?? "#000000";
const d = (index: number) => neutralDark[index] ?? "#000000";

/**
 * Colors that change with the color scheme. Components read them through
 * `antdColorVars` (CSS variables) so light and dark share one set of overrides.
 */
export const lightColors = {
  colorPrimary: BRAND_SEED,
  colorLink: role("blue", "text"),
  /** Primary text on hover and press, such as default buttons. */
  colorPrimaryTextHover: shade("blue", 6),
  colorPrimaryTextActive: shade("blue", 7),
  /** Body text: one step off black, which is gentler on white over long reads. */
  colorText: n(8),
  colorTextSecondary: n(6),
  colorTextTertiary: n(6),
  colorTextDescription: n(6),
  colorTextPlaceholder: n(6),
  /** Disabled controls: recessed fill, lighter border and text. */
  colorBgContainerDisabled: n(1),
  colorBorderDisabled: n(2),
  colorTextDisabled: n(4),
  /** Control border. */
  colorBorder: n(3),
  /** Dividers, card and table borders. */
  colorBorderSecondary: n(1),
  colorBorderHover: BRAND_SEED,
  colorBorderActive: shade("blue", 7),
  /** Unchecked checkboxes and radios: 3:1 against the surface. */
  colorStrokeAccessible: n(6),
  /** Row and nav hover. */
  colorFillHover: n(0),
  /** Selected nav item fill. */
  colorFillSelected: n(1),
  colorBgLayout: n(0),
  /** Recessed control fill, such as the segmented track. */
  colorBgInset: n(1),
  /** Page, header, sidebar, and cards. One surface so the shell stays consistent. */
  colorBgContainer: "#ffffff",
  /** Elevated floaters (dropdown, menu, modal). */
  colorBgElevated: "#ffffff",
  colorFillSecondary: withAlpha(n(7), 0.08),
  /** Collapse (accordion) header fill. Table headers stay on `colorBgContainer`. */
  colorFillAlter: withAlpha(n(7), 0.04),
  /** Backdrop behind modals, drawers and tours. */
  colorBgMask: withAlpha(n(9), 0.32),
  /** Tooltip surface. */
  colorBgSpotlight: n(9),
  colorSuccess: ANTD_COLOR_SUCCESS,
  colorError: ANTD_COLOR_ERROR,
  colorWarning: ANTD_COLOR_WARNING,
  controlItemBgHover: withAlpha(n(7), 0.05),
  /** Selected option fill. */
  controlItemBgActive: shade("blue", 0),
  controlItemBgActiveHover: shade("blue", 1),
  /** Focus ring around the primary border. */
  controlOutline: withAlpha(BRAND_SEED, 0.22),
  boxShadowTertiary:
    "0 1px 2px rgba(17, 19, 26, 0.08), 0 1px 3px rgba(17, 19, 26, 0.06)",
  /** Dropdowns, menus and popovers. */
  boxShadowSecondary:
    "0 6px 16px -4px rgba(17, 19, 26, 0.12), 0 2px 6px -2px rgba(17, 19, 26, 0.08)",
  /** Dialogs and drawers. */
  boxShadowCard:
    "0 16px 32px -8px rgba(17, 19, 26, 0.16), 0 4px 10px -4px rgba(17, 19, 26, 0.08)",
};

export type SchemeColors = Record<keyof typeof lightColors, string>;
export type SchemeColorKey = keyof SchemeColors;

/**
 * Dark scheme: brand-tinted dark neutrals, lighter brand steps for links and
 * focus. Filled actions keep the light-scheme fills.
 */
export const darkColors: SchemeColors = {
  colorPrimary: BRAND_SEED,
  colorLink: role("blue", "darkText"),
  colorPrimaryTextHover: shade("blue", 3),
  colorPrimaryTextActive: shade("blue", 2),
  colorText: d(0),
  colorTextSecondary: d(2),
  colorTextTertiary: d(2),
  colorTextDescription: d(2),
  colorTextPlaceholder: d(2),
  colorBgContainerDisabled: d(7),
  colorBorderDisabled: d(6),
  colorTextDisabled: d(3),
  colorBorder: d(5),
  colorBorderSecondary: d(6),
  colorBorderHover: shade("blue", 4),
  colorBorderActive: shade("blue", 3),
  colorStrokeAccessible: d(2),
  colorFillHover: composite(withAlpha(d(0), 0.04), DARK_SURFACE),
  colorFillSelected: d(6),
  colorBgLayout: d(7),
  colorBgInset: d(6),
  colorBgContainer: DARK_SURFACE,
  colorBgElevated: d(7),
  colorFillSecondary: withAlpha(d(0), 0.08),
  colorFillAlter: withAlpha(d(0), 0.04),
  colorBgMask: withAlpha(d(9), 0.64),
  colorBgSpotlight: d(5),
  colorSuccess: role("green", "darkText"),
  colorError: role("red", "darkText"),
  colorWarning: role("orange", "darkText"),
  controlItemBgHover: withAlpha(d(0), 0.05),
  controlItemBgActive: withAlpha(shade("blue", 4), 0.18),
  controlItemBgActiveHover: withAlpha(shade("blue", 4), 0.26),
  controlOutline: withAlpha(shade("blue", 4), 0.4),
  boxShadowTertiary:
    "0 1px 2px rgba(0, 0, 0, 0.4), 0 1px 3px rgba(0, 0, 0, 0.3)",
  boxShadowSecondary:
    "0 6px 16px -4px rgba(0, 0, 0, 0.5), 0 2px 6px -2px rgba(0, 0, 0, 0.4)",
  boxShadowCard:
    "0 16px 32px -8px rgba(0, 0, 0, 0.55), 0 4px 10px -4px rgba(0, 0, 0, 0.4)",
};

const kebab = (key: string) =>
  key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** CSS variable name for each scheme color, such as `--antd-color-bg-container`. */
export const antdColorVarName = (key: SchemeColorKey) => `--antd-${kebab(key)}`;

/** `var(--antd-…)` reference for each scheme color. */
export const antdColorVars = Object.fromEntries(
  Object.keys(lightColors).map((key) => [
    key,
    `var(${antdColorVarName(key as SchemeColorKey)})`,
  ]),
) as Record<SchemeColorKey, string>;

export const densities = ["compact", "comfortable"] as const;
export type Density = (typeof densities)[number];

/**
 * Type scale and control heights per density. Compact is the default
 * (14px text, 32px controls); comfortable is one step larger.
 */
export const densitySizes = {
  compact: {
    fontSize: 14,
    fontSizeSM: 12,
    fontSizeLG: 16,
    /** Ant `fontSizeXL`: section titles. */
    fontSizeXL: 18,
    /** Ant `fontSizeHeading3`: page titles. */
    fontSizeHeading3: 22,
    /** Line boxes: 18, 22, 24, 26 and 30px. */
    lineHeightSM: 18,
    lineHeightBase: 22,
    lineHeightLG: 24,
    lineHeightXL: 26,
    lineHeightHeading3: 30,
    controlHeight: 32,
    controlHeightSM: 24,
    controlHeightLG: 40,
  },
  comfortable: {
    fontSize: 15,
    fontSizeSM: 13,
    fontSizeLG: 17,
    fontSizeXL: 20,
    fontSizeHeading3: 24,
    lineHeightSM: 20,
    lineHeightBase: 24,
    lineHeightLG: 26,
    lineHeightXL: 28,
    lineHeightHeading3: 32,
    controlHeight: 36,
    controlHeightSM: 28,
    controlHeightLG: 44,
  },
} satisfies Record<Density, Record<string, number>>;

export const antdScalars = {
  ...lightColors,
  ...densitySizes.compact,
  /** Line height of body text as a ratio. */
  lineHeight:
    densitySizes.compact.lineHeightBase / densitySizes.compact.fontSize,
  controlOutlineWidth: 2,
  borderRadius: 6,
  borderRadiusSM: 4,
  borderRadiusLG: 10,
  borderRadiusXS: 2,
  paddingXXS: 4,
  paddingXS: 8,
  paddingSM: 12,
  padding: 16,
  paddingLG: 24,
  marginXS: 8,
  marginSM: 12,
  /** Ant `motionDurationMid` in seconds and `motionEaseInOut`. */
  motionDurationMid: 0.2,
  motionEaseInOut: "cubic-bezier(0.645, 0.045, 0.355, 1)",
};

export type AntdScalars = typeof antdScalars;

/** Sizes as CSS variables so density can change them without new overrides. */
export const antdSizeVars = {
  controlHeight: "var(--antd-control-height)",
  controlHeightSM: "var(--antd-control-height-sm)",
  controlHeightLG: "var(--antd-control-height-lg)",
  fontSize: "var(--mantine-font-size-sm)",
  fontSizeSM: "var(--mantine-font-size-xs)",
  fontSizeLG: "var(--mantine-font-size-md)",
  fontSizeXL: "var(--mantine-font-size-lg)",
  lineHeight: "var(--mantine-line-height-sm)",
} as const;

export const isAntdPaletteName = (value: string): value is AntdPaletteName =>
  value in antdPaletteRoles;

export const paletteTextColor = (
  name: AntdPaletteName,
  colors: Pick<SchemeColors, "colorTextSecondary"> = lightColors,
) => (name === "gray" ? colors.colorTextSecondary : role(name, "text"));

export const paletteDarkTextColor = (
  name: AntdPaletteName,
  colors: Pick<SchemeColors, "colorTextSecondary"> = darkColors,
) => (name === "gray" ? colors.colorTextSecondary : role(name, "darkText"));

/** Colored text on the dark light-variant tint, such as badge labels. */
export const paletteDarkTintTextColor = (
  name: AntdPaletteName,
  colors: Pick<SchemeColors, "colorTextSecondary"> = darkColors,
) => (name === "gray" ? colors.colorTextSecondary : role(name, "darkTintText"));

export const paletteActiveColor = (name: AntdPaletteName) =>
  shade(name, Math.min(antdPaletteRoles[name].filled + 2, 9));

const V = antdColorVars;
const S = antdSizeVars;

/**
 * Ant component token names. Colors and sizes are CSS variables so they follow
 * the color scheme and density.
 */
export const antdComponentTokens = {
  Button: {
    paddingInline: antdScalars.paddingSM - 1,
    paddingInlineSM: antdScalars.paddingXS - 1,
    /** Default action: surface fill, primary border and darker primary text on hover. */
    defaultHoverBg: V.colorBgContainer,
    defaultHoverColor: V.colorPrimaryTextHover,
    defaultHoverBorderColor: V.colorBorderHover,
    defaultActiveBg: V.colorBgContainer,
    defaultActiveColor: V.colorPrimaryTextActive,
    defaultActiveBorderColor: V.colorBorderActive,
    fontWeight: 600,
  },
  Input: {
    /** Focus turns the whole border brand blue and adds a soft ring. */
    activeBorderColor: V.colorPrimary,
    activeShadow: `0 0 0 ${antdScalars.controlOutlineWidth}px ${V.controlOutline}`,
    hoverBorderColor: V.colorBorderHover,
    paddingInline: antdScalars.paddingXS - 1,
    paddingInlineSM: antdScalars.paddingXXS + 3,
  },
  Select: {
    optionActiveBg: V.controlItemBgHover,
    optionSelectedBg: V.controlItemBgActive,
    optionSelectedColor: V.colorText,
    optionSelectedFontWeight: 600,
    optionPadding: `6px ${antdScalars.paddingXS}px`,
    optionHeight: S.controlHeight,
  },
  Tabs: {
    itemColor: V.colorTextSecondary,
    itemHoverColor: V.colorText,
    itemSelectedColor: V.colorText,
    /** Underline under the selected tab; hovered tabs show a neutral one. */
    inkBarColor: V.colorPrimary,
    inkBarHoverColor: V.colorBorderHover,
    inkBarHeight: 3,
    /** Fixed tab gap. It is not `margin`. */
    horizontalItemGutter: 16,
    horizontalItemPadding: `${antdScalars.paddingXS}px 0`,
  },
  Table: {
    headerBg: V.colorBgContainer,
    headerColor: V.colorTextSecondary,
    rowHoverBg: V.colorFillHover,
    borderColor: V.colorBorderSecondary,
  },
  NavLink: {
    height: S.controlHeight,
    hoverBg: V.colorFillHover,
    selectedBg: V.colorFillSelected,
    selectedColor: V.colorText,
    indicatorColor: V.colorPrimary,
    indicatorWidth: 3,
  },
  Card: {
    borderColor: V.colorBorderSecondary,
    hoverBorderColor: V.colorBorderHover,
    hoverShadow: "var(--mantine-shadow-xs)",
  },
  /** Selected item is filled with the primary color; the track fits its items. */
  Segmented: {
    trackBg: V.colorBgInset,
    trackPadding: 2,
    itemSelectedBg: ANTD_COLOR_PRIMARY,
    itemSelectedColor: "#ffffff",
    itemColor: V.colorTextSecondary,
    /** Block padding so the control matches `controlHeight` (2 + p + 20 + p + 2). */
    itemPaddingBlock: `calc((${S.controlHeight} - 24px) / 2)`,
    itemPaddingInline: antdScalars.paddingXS + 2,
    itemLineHeight: 20,
  },
  Modal: {
    contentBg: V.colorBgElevated,
    titleFontSize: S.fontSizeXL,
    /** Block half of `contentPadding`. */
    paddingBlock: antdScalars.padding,
    paddingInline: antdScalars.padding,
    /** Gap between the title row and the body. */
    headerMarginBottom: antdScalars.marginSM,
  },
} as const;
