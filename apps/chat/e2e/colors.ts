import { FastColor } from "@ant-design/fast-color";

import { darkColors, lightColors } from "@xone/ui/theme/antd-tokens";

/** Computed-style form of a token color, such as `rgb(62, 87, 208)`. */
export const rgb = (color: string) => {
  const { r, g, b } = new FastColor(color).toRgb();
  return `rgb(${r}, ${g}, ${b})`;
};

export { darkColors, lightColors };
