import { antdColorVars, antdScalars } from "./antd-tokens";

export const dropdownZIndex = 1400;

export const elevatedDropdownProps = {
  shadow: "md",
  radius: "lg",
  offset: 4,
  transitionProps: { duration: antdScalars.motionDurationMid * 1000 },
} as const;

/**
 * Dropdown panel chrome. Select-like inputs render their Combobox under their
 * own static selector, so they need these styles too; Combobox theme defaults
 * already cover portal, shadow, radius and z-index.
 */
export const elevatedDropdownPanelStyles = {
  dropdown: {
    backgroundColor: antdColorVars.colorBgElevated,
    border: `1px solid ${antdColorVars.colorBorderSecondary}`,
    padding: antdScalars.paddingXXS,
  },
} as const;

/** Popover and HoverCard panels: same chrome with roomier padding. */
export const popoverPanelStyles = {
  dropdown: {
    ...elevatedDropdownPanelStyles.dropdown,
    padding: antdScalars.paddingSM,
  },
} as const;
