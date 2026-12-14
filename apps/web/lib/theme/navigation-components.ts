import { Burger, NavLink } from "@mantine/core";

import {
  antdColorVars,
  antdComponentTokens,
  antdScalars,
  antdSizeVars,
} from "./antd-tokens";

const { NavLink: navTokens } = antdComponentTokens;

export const navigationComponents = {
  Burger: Burger.extend({
    defaultProps: { size: 16, lineSize: 2, color: "var(--mantine-color-text)" },
    styles: {
      root: {
        display: "grid",
        placeItems: "center",
        minWidth: antdSizeVars.controlHeight,
        minHeight: antdSizeVars.controlHeight,
        borderRadius: antdScalars.borderRadius,
      },
    },
  }),
  /** Neutral selected fill with a brand indicator bar (see `antd.css`). */
  NavLink: NavLink.extend({
    defaultProps: { variant: "subtle" },
    styles: (_theme, { active }) => ({
      root: {
        minHeight: navTokens.height,
        borderRadius: antdScalars.borderRadius,
        backgroundColor: active ? navTokens.selectedBg : undefined,
        color: active ? navTokens.selectedColor : antdColorVars.colorText,
      },
      label: {
        fontSize: antdSizeVars.fontSize,
        fontWeight: active ? 600 : 400,
        color: active ? navTokens.selectedColor : undefined,
      },
      section: {
        color: active
          ? navTokens.indicatorColor
          : antdColorVars.colorTextSecondary,
      },
    }),
  }),
};
