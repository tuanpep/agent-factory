import { PixelSprite } from "./pixel-sprite";

/** The logo on a 16 by 16 grid. The sites' `icon.svg` and `favicon.ico` files are drawn from the same pixels. */
const DUCK = [
  "................",
  ".......KKKKK....",
  "......KYYYYYK...",
  ".....KYLYYYYYK..",
  ".....KYYYYKYYKK.",
  ".....KYYYYKYKOOK",
  ".....KYYYYYYKRRK",
  ".K...KYYYYYYYKK.",
  "KYK..KDYYYYYK...",
  "KYYKKKYYYYYYYK..",
  "KYYYYYYYYYYYYYK.",
  "KYYLLLLLYYYYYDK.",
  "KYYYDDDDYYYYYDK.",
  ".KDYYYYYYYYYDK..",
  "..KDDDDDDDDDK...",
  "...KKKKKKKKK....",
];

/**
 * The Yellow Duck mark. Decorative by default: put the product name beside it, or pass a `title`.
 * Pixels stay even when `size` is a multiple of 16.
 */
export function DuckMark({
  size = 32,
  title,
}: {
  size?: number;
  title?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      style={{ flex: "none" }}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <PixelSprite rows={DUCK} />
    </svg>
  );
}
