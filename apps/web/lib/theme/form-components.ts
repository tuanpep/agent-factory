import {
  Autocomplete,
  Cascader,
  Chip,
  ColorInput,
  ColorPicker,
  Fieldset,
  FileInput,
  JsonInput,
  MaskInput,
  PasswordInput,
  Pill,
  PillsInput,
  PinInput,
  RangeSlider,
  Rating,
  Slider,
  Switch,
  TagsInput,
  TreeSelect,
} from "@mantine/core";

import { antdColorVars } from "./antd-tokens";
import { elevatedDropdownPanelStyles } from "./dropdown";

const controlSize = { defaultProps: { size: "sm" as const } };
const selectDropdown = {
  defaultProps: { size: "sm" as const },
  styles: elevatedDropdownPanelStyles,
};

export const formComponents = {
  Autocomplete: Autocomplete.extend(selectDropdown),
  TagsInput: TagsInput.extend(selectDropdown),
  Cascader: Cascader.extend(selectDropdown),
  TreeSelect: TreeSelect.extend(selectDropdown),
  PasswordInput: PasswordInput.extend(controlSize),
  FileInput: FileInput.extend(controlSize),
  ColorInput: ColorInput.extend(controlSize),
  JsonInput: JsonInput.extend(controlSize),
  MaskInput: MaskInput.extend(controlSize),
  PillsInput: PillsInput.extend(controlSize),
  PinInput: PinInput.extend(controlSize),
  Pill: Pill.extend({ defaultProps: { size: "sm", radius: "sm" } }),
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
  Slider: Slider.extend({ defaultProps: { size: 4, thumbSize: 10 } }),
  RangeSlider: RangeSlider.extend({ defaultProps: { size: 4, thumbSize: 10 } }),
  Rating: Rating.extend({ defaultProps: { color: "yellow" } }),
  ColorPicker: ColorPicker.extend(controlSize),
  Fieldset: Fieldset.extend({
    styles: { root: { borderColor: antdColorVars.colorBorder } },
  }),
  Chip: Chip.extend({ defaultProps: { size: "sm", radius: "sm" } }),
};
