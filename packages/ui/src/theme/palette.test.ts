import { generate } from "@ant-design/colors";
import { expect, test } from "vitest";

import {
  composite,
  contrastRatio,
  DARK_SURFACE,
  LIGHT_SURFACE,
  TEXT_CONTRAST_TARGET,
  paletteRoles,
  withAlpha,
} from "./palette";

test("composites translucent colors to a valid hex", () => {
  expect(composite(withAlpha("#3e57d0", 0.24), "#17181f")).toMatch(
    /^#[0-9a-f]{6}$/,
  );
  expect(composite(withAlpha("#000000", 0.5), "#ffffff")).toBe("#808080");
});

test.each(["#3e57d0", "#e07b16", "#13c2c2", "#fadb14", "#7a4fe0", "#d03a4f"])(
  "picks readable shades for seed %s",
  (seed) => {
    const palette = generate(seed);
    const { text, darkText } = paletteRoles(palette);

    expect(contrastRatio(palette[text]!, LIGHT_SURFACE)).toBeGreaterThanOrEqual(
      TEXT_CONTRAST_TARGET,
    );
    expect(
      contrastRatio(palette[darkText]!, DARK_SURFACE),
    ).toBeGreaterThanOrEqual(TEXT_CONTRAST_TARGET);
  },
);
