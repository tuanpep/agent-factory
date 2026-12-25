import classes from "./factory-line.module.css";
import { Sprite } from "./sprite";

const ROBOT = [
  ".....KK",
  ".....KK",
  ".KKKKKKKKKK",
  "KCCCCCCCCCCK",
  "KCKKCCCCKKCK",
  "KCKKCCCCKKCK",
  "KCCCCCCCCCCK",
  "KCCKKKKKKCCK",
  ".KKKKKKKKKK",
  "..KBBBBBBK",
  ".KKBBYYBBKK",
  "K.KBBYYBBK.K",
  "..KBBBBBBK",
  "..KKKKKKKK",
];

const TICK = ["......G", ".....GG", "G...GG", "GG.GG", ".GGG", "..G"];

const CRATE = [
  "KKKKKKKKKKKKKKKK",
  "KYYYYYYYYYYYYYYK",
  "KDDDDDDDDDDDDDDK",
  "KYYYYYYYYYYYYYYK",
  "KDDDDDDDDDDDDDDK",
  "KKKKKKKKKKKKKKKK",
];

const SPEED = ["..OOO", "", "OOOOO", "", "..OOO"];

const LENS = [
  ".KKKK",
  "KWWWWK",
  "KWWWWK",
  "KWWWWK",
  "KWWWWK",
  ".KKKKK",
  ".....KK",
  "......KK",
];

/** A drawing in one ink on white: the robot before it is built. */
const PLAN = { K: "#2b93ae", C: "#ffffff", B: "#ffffff", Y: "#ffffff" };

/** The same robot at each stop: drawn, tested, packed, working and inspected. */
const STATIONS = {
  design: <Sprite rows={ROBOT} x={8} y={2} colors={PLAN} />,
  test: (
    <>
      <Sprite rows={ROBOT} x={8} y={2} />
      <Sprite rows={TICK} x={21} y={3} />
    </>
  ),
  release: (
    <>
      <Sprite rows={ROBOT} x={8} y={1} />
      <Sprite rows={CRATE} x={6} y={10} />
    </>
  ),
  run: (
    <>
      <Sprite rows={ROBOT} x={8} y={2} />
      <Sprite rows={SPEED} x={1} y={6} />
    </>
  ),
  inspect: (
    <>
      <Sprite rows={ROBOT} x={8} y={2} />
      <Sprite rows={LENS} x={20} y={6} />
    </>
  ),
};

export type Station = keyof typeof STATIONS;
export const stations = Object.keys(STATIONS) as Station[];

/** One stop on the production line, standing on the belt. */
export function StationArt({ station }: { station: Station }) {
  return (
    <div className={classes.station} aria-hidden>
      <svg viewBox="0 0 28 16" shapeRendering="crispEdges">
        {STATIONS[station]}
      </svg>
    </div>
  );
}
