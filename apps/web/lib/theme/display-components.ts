import {
  Alert,
  Avatar,
  Card,
  DataList,
  Divider,
  Indicator,
  Loader,
  Notification,
  Progress,
  Skeleton,
  ThemeIcon,
  Timeline,
} from "@mantine/core";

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
  Notification: Notification.extend({
    defaultProps: { radius: "lg", withBorder: false },
    styles: {
      root: { boxShadow: "var(--mantine-shadow-md)" },
      title: { fontSize: antdSizeVars.fontSizeLG },
      description: {
        fontSize: antdSizeVars.fontSize,
        lineHeight: antdSizeVars.lineHeight,
      },
    },
  }),
  Avatar: Avatar.extend({ defaultProps: { radius: "xl", size: 28 } }),
  ThemeIcon: ThemeIcon.extend({
    defaultProps: { size: antdScalars.controlHeightSM + 4, variant: "light" },
  }),
  Indicator: Indicator.extend({ defaultProps: { color: "red" } }),
  Progress: Progress.extend({ defaultProps: { size: 6, radius: "xl" } }),
  Skeleton: Skeleton.extend({ defaultProps: { radius: "sm" } }),
  Loader: Loader.extend({ defaultProps: { size: "sm" } }),
  Divider: Divider.extend({
    defaultProps: { color: antdColorVars.colorBorderSecondary },
  }),
  DataList: DataList.extend({
    styles: {
      itemLabel: { color: antdColorVars.colorTextDescription },
    },
  }),
  Timeline: Timeline.extend({
    defaultProps: { bulletSize: 10, lineWidth: 2 },
  }),
};
