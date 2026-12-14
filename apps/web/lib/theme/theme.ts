import {
  mergeThemeOverrides,
  type CSSVariablesResolver,
  type MantineThemeOverride,
} from "@mantine/core";

import {
  antdColorVars,
  antdComponentTokens,
  type Density,
} from "./antd-tokens";
import { themeComponents } from "./components";
import { densityTheme, themeTokens } from "./tokens";
import { antdSchemeVariables, readAntdScalars } from "./variant-colors";

/** Compact theme; `createAppTheme` swaps the density. */
export const theme = mergeThemeOverrides(themeTokens, themeComponents);

const themes: Record<Density, MantineThemeOverride> = {
  compact: theme,
  comfortable: mergeThemeOverrides(theme, densityTheme("comfortable")),
};

export const createAppTheme = (density: Density) => themes[density];

const { Button, Card, Input, NavLink, Select, Tabs } = antdComponentTokens;
const V = antdColorVars;

export const cssVariablesResolver: CSSVariablesResolver = (theme) => {
  const antd = readAntdScalars(theme);

  return {
    variables: {
      "--antd-control-height-sm": `${antd.controlHeightSM}px`,
      "--antd-control-height": `${antd.controlHeight}px`,
      "--antd-control-height-lg": `${antd.controlHeightLG}px`,
      "--antd-motion-duration-mid": `${antd.motionDurationMid}s`,
      "--antd-motion-ease": antd.motionEaseInOut,
      "--antd-color-bg-text-hover": V.colorFillSecondary,
      "--antd-icon-color": V.colorTextTertiary,
      "--antd-icon-hover-bg": V.colorFillSecondary,
      "--antd-button-hover-bg": Button.defaultHoverBg,
      "--antd-button-hover-border": Button.defaultHoverBorderColor,
      "--antd-button-active-bg-default": Button.defaultActiveBg,
      "--antd-button-active-border": Button.defaultActiveBorderColor,
      "--antd-button-hover-color": Button.defaultHoverColor,
      "--antd-button-active-color": Button.defaultActiveColor,
      "--antd-button-font-weight": String(Button.fontWeight),
      "--antd-input-focus-shadow": Input.activeShadow,
      "--antd-input-focus-border": Input.activeBorderColor,
      "--antd-input-hover-border": Input.hoverBorderColor,
      "--antd-stroke-accessible": V.colorStrokeAccessible,
      "--antd-nav-height": NavLink.height,
      "--antd-nav-hover-bg": NavLink.hoverBg,
      "--antd-nav-selected-bg": NavLink.selectedBg,
      "--antd-nav-selected-color": NavLink.selectedColor,
      "--antd-nav-indicator": NavLink.indicatorColor,
      "--antd-nav-indicator-width": `${NavLink.indicatorWidth}px`,
      "--antd-card-hover-border": Card.hoverBorderColor,
      "--antd-card-hover-shadow": Card.hoverShadow,
      "--antd-option-active-bg": Select.optionActiveBg,
      "--antd-option-selected-bg": Select.optionSelectedBg,
      "--antd-option-selected-hover-bg": V.controlItemBgActiveHover,
      "--antd-option-selected-color": Select.optionSelectedColor,
      "--antd-option-selected-weight": String(Select.optionSelectedFontWeight),
      "--antd-option-padding": Select.optionPadding,
      "--antd-option-height": Select.optionHeight,
      "--antd-tab-color": Tabs.itemColor,
      "--antd-tab-hover-color": Tabs.itemHoverColor,
      "--antd-tab-selected-color": Tabs.itemSelectedColor,
      "--antd-tab-gap": `${Tabs.horizontalItemGutter}px`,
      "--antd-tab-padding": Tabs.horizontalItemPadding,
      "--antd-tab-ink": Tabs.inkBarColor,
      "--antd-tab-ink-hover": Tabs.inkBarHoverColor,
      "--antd-tab-ink-height": `${Tabs.inkBarHeight}px`,
    },
    light: antdSchemeVariables(theme, "light"),
    dark: antdSchemeVariables(theme, "dark"),
  };
};
