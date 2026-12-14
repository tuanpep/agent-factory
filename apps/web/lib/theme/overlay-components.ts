import { AppShell, Combobox, Drawer, Modal, Tooltip } from "@mantine/core";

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
} from "./dropdown";

const OVERLAY_Z_INDEX = {
  modal: 1300,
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
export const defaultControlSize = "sm" as const;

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
        fontSize: antdSizeVars.fontSize,
        padding: `${antdScalars.paddingXS - 2}px ${antdScalars.paddingXS}px`,
        boxShadow: "var(--mantine-shadow-md)",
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
