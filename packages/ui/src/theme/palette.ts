/**
 * Original color system for this console. Every ramp is generated from a seed
 * with `@ant-design/colors` `generate()` (MIT) or taken from its presets, and
 * neutrals are tinted with the brand hue. Change a seed here and the whole
 * theme, including dark mode, follows.
 */
import { generate, presetPalettes } from "@ant-design/colors";
import { FastColor } from "@ant-design/fast-color";

/** Product primary: actions, links, focus and selection. The duck mark stays yellow. */
export const BRAND_SEED = "#3e57d0";

/** Pond blue for neutral information and work in progress, never for actions. */
export const INFO_SEED = "#1f7fb8";

/** Status seeds, chosen to sit with the brand and keep white labels readable. */
export const SUCCESS_SEED = "#24b36b";
export const ERROR_SEED = "#d03a4f";
export const WARNING_SEED = "#e07b16";

/** Light page surface and dark page surface, used for contrast decisions. */
export const LIGHT_SURFACE = "#ffffff";

/** Minimum contrast for labels on filled controls (WCAG AA, normal text). */
export const MIN_TEXT_CONTRAST = 4.5;

/** Minimum contrast for borders, indicators and focus rings (WCAG 1.4.11). */
export const MIN_STROKE_CONTRAST = 3;

/**
 * Target for colored text (links, status labels, badge text). The console
 * uses 12–14px type, so aim for WCAG AAA rather than the AA minimum.
 */
export const TEXT_CONTRAST_TARGET = 7;

/** Colored text on a dark tint (badges): AA with headroom, still saturated. */
export const DARK_TINT_CONTRAST = 5.5;

/** Mantine's default `luminanceThreshold` for `autoContrast`. */
const LUMINANCE_THRESHOLD = 0.3;

export const contrastRatio = (a: string, b: string) => {
  const [high, low] = [
    new FastColor(a).getLuminance(),
    new FastColor(b).getLuminance(),
  ].sort((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
};

/** Paints a translucent color over an opaque surface. */
export const composite = (color: string, surface: string) => {
  const top = new FastColor(color);
  const base = new FastColor(surface);
  const alpha = top.a;
  const mix = (a: number, b: number) => Math.round(a * alpha + b * (1 - alpha));
  return new FastColor({
    r: mix(top.r, base.r),
    g: mix(top.g, base.g),
    b: mix(top.b, base.b),
  }).toHexString();
};

export const withAlpha = (color: string, alpha: number) =>
  new FastColor(color).setA(alpha).toRgbString();

/** Ten neutral steps from near-white to near-black, tinted with `hue`. */
const neutralRamp = (hue: number, saturation: number, lightness: number[]) =>
  lightness.map((l) =>
    new FastColor({ h: hue, s: saturation, l }).toHexString(),
  );

const brandHue = new FastColor(BRAND_SEED).toHsl().h;

/** Light-scheme neutrals: fills, borders and text. */
export const neutralLight = neutralRamp(
  brandHue,
  0.07,
  [0.975, 0.945, 0.9, 0.84, 0.7, 0.58, 0.4, 0.3, 0.19, 0.1],
);

/** Dark-scheme neutrals, lightest first (Mantine's `dark` palette order). */
export const neutralDark = neutralRamp(
  brandHue,
  0.08,
  [0.86, 0.76, 0.66, 0.5, 0.36, 0.28, 0.21, 0.155, 0.105, 0.075],
);

/** Dark page surface (`dark[8]`). */
export const DARK_SURFACE = neutralDark[8] ?? "#16181f";

type Ramp = readonly string[];

const ramp = (colors: readonly string[]): Ramp => [...colors];

/** Mantine color names mapped to generated or preset ramps (10 steps, seed at 5). */
export const generatedPalettes = {
  brand: ramp(generate(BRAND_SEED)),
  blue: ramp(generate(INFO_SEED)),
  green: ramp(generate(SUCCESS_SEED)),
  red: ramp(generate(ERROR_SEED)),
  orange: ramp(generate(WARNING_SEED)),
  cyan: ramp(presetPalettes.cyan),
  yellow: ramp(presetPalettes.yellow),
  lime: ramp(presetPalettes.lime),
  teal: ramp(generate("#17b890")),
  indigo: ramp(presetPalettes.geekblue),
  grape: ramp(presetPalettes.purple),
  violet: ramp(generate("#7a4fe0")),
  pink: ramp(presetPalettes.magenta),
  gray: ramp(neutralLight),
} as const satisfies Record<string, Ramp>;

export type PaletteName = keyof typeof generatedPalettes;

/** Label color Mantine's `autoContrast` puts on a filled background. */
const filledLabel = (background: string) =>
  new FastColor(background).getLuminance() > LUMINANCE_THRESHOLD
    ? "#000000"
    : "#ffffff";

const firstIndex = (
  palette: Ramp,
  from: number,
  ok: (color: string) => boolean,
  step = 1,
) => {
  for (let index = from; index >= 0 && index < palette.length; index += step) {
    const color = palette[index];
    if (color && ok(color)) {
      return index;
    }
  }
  return step > 0 ? palette.length - 1 : 0;
};

/**
 * Shade roles chosen by contrast so any seed stays readable:
 * - `filled`: the seed (5) or darker, until its label reaches 4.5:1;
 * - `text`: darkest-needed step from 5 reaching `TEXT_CONTRAST_TARGET` on
 *   white and on the step-0 tint (light variant);
 * - `darkText`: lightest-needed step from 5 reaching the target on the dark
 *   surface, for links and colored text. Checking the surface only keeps
 *   these saturated instead of washing them out to pastels;
 * - `darkTintText`: the same on a 24% tint of the filled color (the dark
 *   light variant, such as badges), held to `DARK_TINT_CONTRAST`;
 * - `stroke`: the seed (5) or darker, until a line reaches
 *   `MIN_STROKE_CONTRAST` on white. A bright brand needs this to stay visible.
 */
export const paletteRoles = (palette: Ramp) => {
  const filled = firstIndex(
    palette,
    5,
    (color) => contrastRatio(filledLabel(color), color) >= MIN_TEXT_CONTRAST,
  );
  const tint = palette[0] ?? LIGHT_SURFACE;
  const text = firstIndex(
    palette,
    5,
    (color) =>
      contrastRatio(color, LIGHT_SURFACE) >= TEXT_CONTRAST_TARGET &&
      contrastRatio(color, tint) >= TEXT_CONTRAST_TARGET,
  );
  const darkTint = composite(
    withAlpha(palette[filled] ?? BRAND_SEED, 0.24),
    DARK_SURFACE,
  );
  const darkText = firstIndex(
    palette,
    5,
    (color) => contrastRatio(color, DARK_SURFACE) >= TEXT_CONTRAST_TARGET,
    -1,
  );
  const darkTintText = firstIndex(
    palette,
    5,
    (color) =>
      contrastRatio(color, DARK_SURFACE) >= TEXT_CONTRAST_TARGET &&
      contrastRatio(color, darkTint) >= DARK_TINT_CONTRAST,
    -1,
  );
  const stroke = firstIndex(
    palette,
    5,
    (color) => contrastRatio(color, LIGHT_SURFACE) >= MIN_STROKE_CONTRAST,
  );
  return { filled, text, darkText, darkTintText, stroke };
};
