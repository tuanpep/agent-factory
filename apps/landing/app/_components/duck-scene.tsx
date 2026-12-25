import classes from "./duck-scene.module.css";
import { COLORS, Sprite } from "./sprite";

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

/** One pixel-art duck on a pond, animated in whole-pixel steps like an old console game. */
export function DuckScene({ pauseLabel }: { pauseLabel: string }) {
  return (
    <div className={classes.pond}>
      <svg
        className={classes.scene}
        viewBox="0 0 160 34"
        preserveAspectRatio="xMidYMax slice"
        shapeRendering="crispEdges"
        aria-hidden
      >
        <defs>
          <pattern
            id="dither"
            width="2"
            height="2"
            patternUnits="userSpaceOnUse"
          >
            <path fill="#5fb9cc" d="M0 0h1v1H0zM1 1h1v1H1z" />
          </pattern>
          <pattern
            id="waves"
            width="16"
            height="8"
            patternUnits="userSpaceOnUse"
          >
            <path fill="#a9dfe9" d="M1 1h5v1H1zM10 3h3v1h-3zM4 6h6v1H4z" />
          </pattern>
        </defs>
        <rect y="18" width="160" height="2" fill="url(#dither)" />
        <rect y="20" width="160" height="14" fill="#5fb9cc" />
        <g transform="translate(67 5)">
          <g className={classes.duck}>
            <Sprite rows={DUCK} />
            <g className={classes.wing}>
              <Sprite rows={WING} x={4} y={12} />
            </g>
            <g className={classes.blink}>
              <rect x="14" y="3" width="4" height="4" fill={COLORS.Y} />
              <rect x="15" y="6" width="2" height="1" fill={COLORS.K} />
            </g>
          </g>
        </g>
        <path
          className={classes.wake}
          fill="#ffffff"
          d="M59 23h6v1h-6zM91 23h7v1h-7zM54 25h4v1h-4zM100 25h5v1h-5z"
        />
        <rect y="24" width="160" height="10" fill="#2b93ae" />
        <rect
          className={classes.waves}
          x="-16"
          y="24"
          width="192"
          height="10"
          fill="url(#waves)"
        />
      </svg>
      <label className={classes.pause}>
        <input type="checkbox" />
        {pauseLabel}
      </label>
    </div>
  );
}
