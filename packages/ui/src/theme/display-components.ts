import { Alert, Avatar, Card, Divider, Loader, ThemeIcon } from "@mantine/core";

import {
  antdColorVars,
  antdComponentTokens,
  antdScalars,
  antdSizeVars,
} from "./antd-tokens";

/** Ant-inspired defaults, without overriding per-instance colors or variants. */
export const displayComponents = {
  Card: Card.extend({
    defaultProps: {
      withBorder: true,
      radius: "lg",
      padding: antdScalars.paddingSM,
    },
    styles: {
      root: { borderColor: antdComponentTokens.Card.borderColor },
    },
  }),
  Alert: Alert.extend({
    defaultProps: { radius: "lg" },
    styles: {
      root: {
        padding: `${antdScalars.paddingXS}px ${antdScalars.paddingSM}px`,
      },
      label: { fontSize: antdSizeVars.fontSize },
      message: {
        fontSize: antdSizeVars.fontSize,
        lineHeight: antdSizeVars.lineHeight,
      },
    },
  }),
  Avatar: Avatar.extend({ defaultProps: { radius: "xl", size: 28 } }),
  ThemeIcon: ThemeIcon.extend({
    defaultProps: { size: antdScalars.controlHeightSM + 4, variant: "light" },
  }),
  Loader: Loader.extend({
    defaultProps: { size: "sm", color: antdColorVars.colorPrimaryStroke },
  }),
  Divider: Divider.extend({
    defaultProps: { color: antdColorVars.colorBorderSecondary },
  }),
};
