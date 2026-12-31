import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Checkbox,
  CloseButton,
  createTheme,
  Input,
  InputBase,
  NativeSelect,
  Paper,
  SegmentedControl,
  Select,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";

import {
  antdColorVars,
  antdComponentTokens,
  antdSizeVars,
  isAntdPaletteName,
  paletteActiveColor,
} from "./antd-tokens";
import { displayComponents } from "./display-components";
import { elevatedDropdownPanelStyles } from "./dropdown";
import { navigationComponents } from "./navigation-components";
import {
  defaultControlSize,
  elevatedRadius,
  overlayComponents,
} from "./overlay-components";
import { semanticTextStyle } from "./semantic-colors";

/** Sizes above the 40px large control, kept for Mantine's lg and xl. */
const extendedControlSize = {
  lg: "48px",
  xl: "56px",
} as const;

const controlSizeVariables = (prefix: string) => ({
  [`--${prefix}-xs`]: antdSizeVars.controlHeightSM,
  [`--${prefix}-sm`]: antdSizeVars.controlHeight,
  [`--${prefix}-md`]: antdSizeVars.controlHeightLG,
  [`--${prefix}-lg`]: extendedControlSize.lg,
  [`--${prefix}-xl`]: extendedControlSize.xl,
});

const inputDefaults = {
  size: defaultControlSize,
} as const;

const { Button: buttonTokens, Segmented } = antdComponentTokens;

export const themeComponents = createTheme({
  components: {
    ...displayComponents,
    ...navigationComponents,
    Text: Text.extend({
      styles: (theme, { c }) => semanticTextStyle(c, theme),
    }),
    Input: Input.extend({
      defaultProps: inputDefaults,
      styles: (_theme, props) => {
        const variant = props.variant ?? "default";
        const quiet = variant === "default" && !props.error && !props.success;
        return {
          wrapper: {
            ...controlSizeVariables("input-height"),
            // Padding is the same in every state so text does not shift on error.
            ...(variant === "unstyled"
              ? {}
              : {
                  "--input-padding": `${
                    props.size === "xs"
                      ? antdComponentTokens.Input.paddingInlineSM
                      : antdComponentTokens.Input.paddingInline
                  }px`,
                }),
            ...(quiet
              ? {
                  "--input-bd": antdColorVars.colorBorderControl,
                  "--input-bd-focus":
                    antdComponentTokens.Input.activeBorderColor,
                }
              : {}),
          },
        };
      },
    }),
    InputBase: InputBase.extend({ defaultProps: inputDefaults }),
    Button: Button.extend({
      defaultProps: {
        size: defaultControlSize,
        variant: "default",
      },
      vars: (_theme, { variant }) => ({
        root: {
          ...controlSizeVariables("button-height"),
          "--button-padding-x-xs": `${buttonTokens.paddingInlineSM}px`,
          "--button-padding-x-sm": `${buttonTokens.paddingInline}px`,
          "--button-padding-x-md": `${buttonTokens.paddingInline}px`,
          "--button-hover":
            variant === "default" ? buttonTokens.defaultHoverBg : undefined,
        },
      }),
      styles: (theme, { variant, color }) => {
        if (variant !== "filled") {
          return {};
        }
        const name = typeof color === "string" ? color : theme.primaryColor;
        return {
          root: {
            ...(isAntdPaletteName(name)
              ? { "--antd-button-active-bg": paletteActiveColor(name) }
              : {}),
          },
        };
      },
    }),
    SegmentedControl: SegmentedControl.extend({
      defaultProps: {
        size: "sm",
        withItemsBorders: false,
      },
      styles: (_theme, { fullWidth }) => ({
        root: {
          backgroundColor: Segmented.trackBg,
          padding: Segmented.trackPadding,
          // Fit the items instead of stretching inside flex columns.
          alignSelf: fullWidth ? undefined : "flex-start",
        },
        label: {
          lineHeight: `${Segmented.itemLineHeight}px`,
          fontWeight: 600,
        },
      }),
      vars: (_theme, { color }) => ({
        root: {
          "--sc-padding-sm": `${Segmented.itemPaddingBlock} ${Segmented.itemPaddingInline}px`,
          "--sc-color": color ? undefined : Segmented.itemSelectedBg,
          "--sc-label-color": color ? undefined : Segmented.itemSelectedColor,
        },
      }),
    }),
    ActionIcon: ActionIcon.extend({
      defaultProps: {
        size: "sm",
        variant: "subtle",
      },
      vars: (_theme, { size }) => ({
        root: {
          ...controlSizeVariables("ai-size-input"),
          /** Default icon buttons meet the 24px minimum target. */
          "--ai-size": size === "sm" ? antdSizeVars.controlHeightSM : undefined,
        },
      }),
    }),
    CloseButton: CloseButton.extend({
      defaultProps: { radius: "sm" },
    }),
    TextInput: TextInput.extend({ defaultProps: inputDefaults }),
    Select: Select.extend({
      defaultProps: inputDefaults,
      styles: elevatedDropdownPanelStyles,
    }),
    NativeSelect: NativeSelect.extend({ defaultProps: inputDefaults }),
    Textarea: Textarea.extend({
      defaultProps: {
        ...inputDefaults,
        minRows: 3,
        autosize: false,
      },
    }),
    Switch: Switch.extend({
      defaultProps: { size: "sm" },
      styles: {
        root: {
          "--switch-height-sm": "22px",
          "--switch-width-sm": "40px",
          "--switch-thumb-size-sm": "18px",
        },
      },
    }),
    Checkbox: Checkbox.extend({
      defaultProps: {
        size: "xs",
        radius: "sm",
      },
    }),
    Tabs: Tabs.extend({
      defaultProps: {
        color: "brand",
        radius: 0,
        variant: "default",
        activateTabWithKeyboard: true,
      },
    }),
    Badge: Badge.extend({
      defaultProps: {
        variant: "light",
        radius: "md",
        size: "sm",
      },
    }),
    Anchor: Anchor.extend({
      // No default `c`: links use `--mantine-color-anchor`, which follows the scheme.
      defaultProps: {
        underline: "hover",
      },
      styles: (theme, { c }) => semanticTextStyle(c, theme),
    }),
    Paper: Paper.extend({
      defaultProps: {
        radius: elevatedRadius,
        withBorder: true,
      },
      styles: {
        root: {
          backgroundColor: antdColorVars.colorBgContainer,
          borderColor: antdColorVars.colorBorderSecondary,
        },
      },
    }),
    ...overlayComponents,
  },
});
