import { createTheme, type MantineColorsTuple } from "@mantine/core";

import { ANTD_PRIMARY_SHADE, antdPalettes } from "./antd-tokens";
import { neutralDark } from "./palette";
import { antdVariantColorResolver } from "./variant-colors";

/** Generated ramps always have 10 steps. */
const tuple = (ramp: readonly string[]) =>
  [...ramp] as unknown as MantineColorsTuple;

/** The shared colors and variant resolver, without type or spacing. */
export const colorTheme = createTheme({
  primaryColor: "brand",
  primaryShade: ANTD_PRIMARY_SHADE,
  autoContrast: true,
  variantColorResolver: antdVariantColorResolver,
  colors: {
    /** Brand-tinted dark neutrals, used by Mantine internals in the dark scheme. */
    dark: tuple(neutralDark),
    brand: tuple(antdPalettes.brand),
    blue: tuple(antdPalettes.blue),
    cyan: tuple(antdPalettes.cyan),
    grape: tuple(antdPalettes.grape),
    gray: tuple(antdPalettes.gray),
    green: tuple(antdPalettes.green),
    indigo: tuple(antdPalettes.indigo),
    lime: tuple(antdPalettes.lime),
    orange: tuple(antdPalettes.orange),
    pink: tuple(antdPalettes.pink),
    red: tuple(antdPalettes.red),
    teal: tuple(antdPalettes.teal),
    violet: tuple(antdPalettes.violet),
    yellow: tuple(antdPalettes.yellow),
  },
});
