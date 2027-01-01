import { PixelSprite } from "@xone/ui/components/pixel-sprite";

/** One 16 by 12 drawing per core feature. */
const FEATURES = {
  connect: [
    "................",
    "...KKK....KKK...",
    "..KBBK....KOOK..",
    ".KBBBKKKK.KOOOK.",
    ".KBBBK....KOOOK.",
    "KKBBBK....KOOOKK",
    "KKBBBK....KOOOKK",
    ".KBBBK....KOOOK.",
    ".KBBBKKKK.KOOOK.",
    "..KBBK....KOOK..",
    "...KKK....KKK...",
  ],
  knowledge: [
    ".KKKKKK..KKKKKK.",
    "KWWWWWWKKWWWWWWK",
    "KWBBBBWKKWBBBBWK",
    "KWWWWWWKKWWWWWWK",
    "KWBBBBWKKWOOOOWK",
    "KWWWWWWKKWOOOOWK",
    "KWBBBWWKKWWWWWWK",
    "KWWWWWWKKWBBBWWK",
    "KKKKKKWKKWKKKKKK",
    "......KKKK......",
  ],
  team: [
    ".....KKKKKK.....",
    "....KCCCCCCK....",
    "....KCKCCKCK....",
    "....KCCCCCCK....",
    ".....KKKKKK.....",
    ".......KK.......",
    "..KKKKKKKKKKKK..",
    ".KKKK.KKKK.KKKK.",
    "KBBBKKGGGKKOOOKK",
    "KBBBKKGGGKKOOOKK",
    "KKKKKKKKKKKKKKKK",
  ],
  improve: [
    "............KKKK",
    "............KGGK",
    "......KKKK..KGGK",
    "......KBBK..KGGK",
    "......KBBK..KGGK",
    "KKKK..KBBK..KGGK",
    "KOOK..KBBK..KGGK",
    "KOOK..KBBK..KGGK",
    "KOOK..KBBK..KGGK",
    "KKKKKKKKKKKKKKKK",
  ],
  automate: [
    "....KKKKKKK.....",
    "..KKWWWKWWWKK...",
    ".KWWWWWKWWWWWK..",
    ".KWWWWWKWWWWWK..",
    "KWWWWWWKWWWWWWK.",
    "KWWWWWWKKKKWWWK.",
    "KWWWWWWWWWWWWWK.",
    ".KWWWWWWWWWWWK..",
    ".KWWWWWWWWWWWK..",
    "..KKWWWWWWWKK...",
    "....KKKKKKK.....",
  ],
  models: [
    "...........K....",
    "...........KK...",
    "KKKKKKKKKKKKKK..",
    "KBBBBBBBBBBBBBK.",
    "KKKKKKKKKKKKKK..",
    "...K.......KK...",
    "..KK.......K....",
    ".KKKKKKKKKKKKKKK",
    "KOOOOOOOOOOOOOOK",
    ".KKKKKKKKKKKKKKK",
    "..KK............",
    "...K............",
  ],
} as const;

export type Feature = keyof typeof FEATURES;
export const features = Object.keys(FEATURES) as Feature[];

export function FeatureArt({ feature }: { feature: Feature }) {
  return (
    <svg
      viewBox="0 0 16 12"
      width={96}
      height={72}
      shapeRendering="crispEdges"
      aria-hidden
    >
      <PixelSprite rows={FEATURES[feature]} />
    </svg>
  );
}
