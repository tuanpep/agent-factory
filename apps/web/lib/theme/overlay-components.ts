import {
  ActionBar,
  AppShell,
  Combobox,
  Dialog,
  Drawer,
  HoverCard,
  Menu,
  Modal,
  Popover,
  Tooltip,
  Tour,
} from "@mantine/core";

import {
  antdColorVars,
  antdComponentTokens,
  antdScalars,
  antdSizeVars,
} from "./antd-tokens";
import {
  dropdownZIndex,
  elevatedDropdownPanelStyles,
  elevatedDropdownProps,
  popoverPanelStyles,
} from "./dropdown";

const OVERLAY_Z_INDEX = {
  modal: 1300,
  menu: dropdownZIndex,
  popover: dropdownZIndex,
  tooltip: 1600,
} as const;

/** Backdrop behind modals and drawers; the mask color carries the opacity. */
const maskOverlayProps = {
  color: antdColorVars.colorBgMask,
  backgroundOpacity: 1,
  blur: 0,
} as const;

/** Ant elevated panels use `borderRadiusLG` (theme `lg`). */
export const elevatedRadius = "lg" as const;
/** Theme shadow key mapped to Ant `boxShadowSecondary`. */
const elevatedShadow = "md" as const;
export const defaultControlSize = "sm" as const;

const tooltipPanelStyles = {
  tooltip: {
    fontSize: antdSizeVars.fontSize,
    padding: `${antdScalars.paddingXS - 2}px ${antdScalars.paddingXS}px`,
    boxShadow: "var(--mantine-shadow-md)",
  },
} as const;

const { Modal: modalTokens } = antdComponentTokens;

/** Modals, drawers, dropdowns, tooltips, and the app shell frame. */
export const overlayComponents = {
  Modal: Modal.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.modal,
      radius: elevatedRadius,
      centered: true,
      size: 520,
      padding: modalTokens.paddingInline,
      overlayProps: maskOverlayProps,
    },
    styles: {
      content: {
        backgroundColor: modalTokens.contentBg,
        boxShadow: "var(--mantine-shadow-xl)",
      },
      header: {
        backgroundColor: modalTokens.contentBg,
        minHeight: "auto",
        paddingTop: modalTokens.paddingBlock,
        paddingBottom: modalTokens.headerMarginBottom,
        paddingInline: modalTokens.paddingInline,
      },
      title: {
        fontSize: modalTokens.titleFontSize,
        fontWeight: 600,
      },
      body: { paddingTop: 0, paddingBottom: modalTokens.paddingBlock },
    },
  }),
  Drawer: Drawer.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.modal,
      withinPortal: true,
      radius: 0,
      offset: 0,
      padding: "lg",
      overlayProps: maskOverlayProps,
    },
    styles: {
      header: {
        backgroundColor: antdColorVars.colorBgContainer,
        borderBottom: `1px solid ${antdColorVars.colorBorderSecondary}`,
        minHeight: "auto",
        paddingBlock: antdScalars.padding,
      },
      title: {
        fontSize: modalTokens.titleFontSize,
        fontWeight: 600,
      },
    },
  }),
  Combobox: Combobox.extend({
    defaultProps: {
      withinPortal: true,
      ...elevatedDropdownProps,
      zIndex: OVERLAY_Z_INDEX.popover,
      dropdownPadding: antdScalars.paddingXXS,
      size: defaultControlSize,
    },
    styles: elevatedDropdownPanelStyles,
  }),
  Menu: Menu.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.menu,
      ...elevatedDropdownProps,
    },
    styles: {
      ...elevatedDropdownPanelStyles,
      item: {
        fontSize: antdSizeVars.fontSize,
        borderRadius: `${antdScalars.borderRadiusSM}px`,
        minHeight: antdSizeVars.controlHeight,
        "--menu-item-hover": antdColorVars.controlItemBgHover,
      },
      label: {
        fontSize: antdSizeVars.fontSizeSM,
        color: antdColorVars.colorTextDescription,
      },
      divider: {
        borderColor: antdColorVars.colorBorderSecondary,
        marginTop: antdScalars.paddingXXS,
        marginBottom: antdScalars.paddingXXS,
      },
    },
  }),
  Popover: Popover.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.popover,
      ...elevatedDropdownProps,
      radius: elevatedRadius,
    },
    styles: popoverPanelStyles,
  }),
  /** HoverCard reads Popover defaults but styles under its own selector. */
  HoverCard: HoverCard.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.popover,
      ...elevatedDropdownProps,
      radius: elevatedRadius,
    },
    styles: popoverPanelStyles,
  }),
  Dialog: Dialog.extend({
    defaultProps: {
      radius: elevatedRadius,
      shadow: elevatedShadow,
      p: "md",
    },
  }),
  Tour: Tour.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.tooltip,
      overlayColor: antdColorVars.colorBgMask,
      tooltipShadow: elevatedShadow,
    },
    styles: {
      tooltip: {
        backgroundColor: antdColorVars.colorBgElevated,
        borderRadius: antdScalars.borderRadiusLG,
      },
      title: { fontSize: antdSizeVars.fontSizeLG, fontWeight: 600 },
    },
  }),
  ActionBar: ActionBar.extend({
    defaultProps: { radius: elevatedRadius, shadow: elevatedShadow },
  }),
  Tooltip: Tooltip.extend({
    defaultProps: {
      zIndex: OVERLAY_Z_INDEX.tooltip,
      openDelay: 100,
      closeDelay: 100,
      offset: 4,
      radius: "md",
      withArrow: true,
      color: antdColorVars.colorBgSpotlight,
      transitionProps: elevatedDropdownProps.transitionProps,
      events: { hover: true, focus: true, touch: false },
    },
    styles: {
      tooltip: {
        ...tooltipPanelStyles.tooltip,
        maxWidth: 250,
      },
    },
  }),
  AppShell: AppShell.extend({
    styles: {
      header: {
        backgroundColor: antdColorVars.colorBgContainer,
        borderBottom: `1px solid ${antdColorVars.colorBorderSecondary}`,
      },
      navbar: {
        backgroundColor: antdColorVars.colorBgContainer,
        borderRight: `1px solid ${antdColorVars.colorBorderSecondary}`,
      },
      main: {
        backgroundColor: antdColorVars.colorBgContainer,
      },
    },
  }),
};
