import { PIXEL_COLORS, PixelSprite } from "@xone/ui/components/pixel-sprite";

import classes from "./duck-scene.module.css";
import { PLAN, ROBOT } from "./factory-line";

/** One character per pixel; a dot is empty. */
const DUCK = [
  "............KKKKKK",
  "..........KKYYYYYYKK",
  ".........KYLLYYYYYYYK",
  ".........KYLYYYYYYYYK",
  "........KYLYYYYKWYYYYK",
  "........KYYYYYYKKYYYKKKK",
  "........KYYYYYYKKYYKOOOOK",
  "........KYYYYYYYYYYKOOOOOK",
  ".K......KYYYYYYYYYYKRRRRK",
  "KYK.....KDYYYYYYYYYYKKKK",
  "KYYKKKKKKKDYYYYYYYYK",
  "KYLYYYYYYYYDDDYYYYYYK",
  "KYLYYYYYYYYYYYYYYYYYDK",
  "KYYYYYYYYYYYYYYYYYYYDK",
  "KYYYYYYYYYYYYYYYYYYYDK",
  ".KYYYYYYYYYYYYYYYYYDDK",
  ".KDYYYYYYYYYYYYYYYYDK",
  "..KDDYYYYYYYYYYYYDDK",
  "...KKDDDDDDDDDDDDKK",
  ".....KKKKKKKKKKKK",
];

const WING = [
  ".KKKKKKKK",
  "KLLLLLLYYK",
  "KYYYYYYYDK",
  ".KYYYYYDK",
  "..KDDDDK",
  "...KKKK",
];

const EYELID = ["YYYY", "YYYY", "YYYY", "YKKY"];
const MACHINE = [
  "KKKKKKKKKKKKKKKKKKKKKKKKKKKK",
  "KOOOOOOOOOOOOOOOOOOOOOOOOOOK",
  "KRRRRRRRRRRRRRRRRRRRRRRRRRRK",
  "KKKKKKKKKKKKKKKKKKKKKKKKKKKK",
  "KBBBBBBBBBBBBBBBBBBBBBBBBBBK",
  "KBBBBBBBBBBKKKKKKBBBBBBBBBBK",
  "KBBKKKKBBBKRRRRRRKBBBKKKKBBK",
  "KBBKCCKBBBKRRRRRRKBBBKCCKBBK",
  "KBBKCCKBBBKRRRRRRKBBBKCCKBBK",
  "KBBKKKKBBBKRRRRRRKBBBKKKKBBK",
  "KBBBBBBBBBBKKKKKKBBBBBBBBBBK",
  "KBBBBBBBBBBBBBBBBBBBBBBBBBBK",
  "KYYKKYYKKYYKKYYKKYYKKYYKKYYK",
  "KYKKYYKKYYKKYYKKYYKKYYKKYYKK",
  "KBBBBBBBBBBBBBBBBBBBBBBBBBBK",
  "KKKKKKKKKKKKKKKKKKKKKKKKKKKK",
];
const LAMP = ["GGGGGG", "GWWGGG", "GGGGGG", "GGGGGG"];

/** Duck yellow, so a finished robot stands out from the drawings and the sky. */
const FINISHED = {
  ...PIXEL_COLORS,
  C: PIXEL_COLORS.Y ?? "",
  Y: PIXEL_COLORS.W ?? "",
};

/** Distance between robots, in scene pixels. The belt moves this far in each cycle. */
const GAP = 24;
/** Enough robots on each side to fill a very wide screen. */
const QUEUE = GAP * 14;

/** A row of robots with one every `GAP` pixels; the machine in the middle always hides the one it is working on. */
function Robots({
  id,
  className,
  colors,
}: {
  id: string;
  className?: string;
  colors?: Record<string, string>;
}) {
  return (
    <svg
      className={className}
      viewBox={`0 0 ${QUEUE} ${ROBOT.length}`}
      shapeRendering="crispEdges"
    >
      <pattern
        id={id}
        width={GAP}
        height={ROBOT.length}
        patternUnits="userSpaceOnUse"
      >
        <PixelSprite rows={ROBOT} x={GAP / 2 - 6} colors={colors} />
      </pattern>
      <rect width={QUEUE} height={ROBOT.length} fill={`url(#${id})`} />
    </svg>
  );
}

/** A sprite in its own box, sized in scene pixels, so moving it never redraws anything else. */
function Layer({
  rows,
  width,
  className,
}: {
  rows: readonly string[];
  width: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${rows.length}`}
      shapeRendering="crispEdges"
    >
      <PixelSprite rows={rows} />
    </svg>
  );
}

/**
 * The duck runs the factory: robots that are only a drawing ride in, the duck jumps on the machine, and finished
 * robots ride out. Everything moves in whole-pixel steps like an old console game.
 */
export function DuckScene({ pauseLabel }: { pauseLabel: string }) {
  return (
    <div className={classes.factory}>
      <div className={classes.scene} aria-hidden>
        <div className={classes.belt} />
        <div className={classes.plans}>
          <Robots id="plans" className={classes.robots} colors={PLAN} />
        </div>
        <div className={classes.finished}>
          <Robots id="finished" className={classes.robots} colors={FINISHED} />
        </div>
        <div className={classes.machine}>
          <Layer rows={MACHINE} width={28} />
          <Layer rows={LAMP} width={6} className={classes.lamp} />
        </div>
        <div className={classes.duck}>
          <Layer rows={DUCK} width={26} />
          <Layer rows={WING} width={10} className={classes.wing} />
          <Layer rows={EYELID} width={4} className={classes.blink} />
        </div>
      </div>
      <label className={classes.pause}>
        <input type="checkbox" />
        {pauseLabel}
      </label>
    </div>
  );
}
