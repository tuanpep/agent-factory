export const COLORS: Record<string, string> = {
  K: "#1f1a0e",
  Y: "#ffc91f",
  L: "#fff0a8",
  D: "#e8a200",
  O: "#f2731c",
  R: "#c24f08",
  W: "#ffffff",
  C: "#bfe6ef",
  B: "#2b93ae",
  G: "#3f7d2c",
};

/** Draws a sprite as one rectangle per run of equal pixels. One character is one pixel; a dot is empty. */
export function Sprite({
  rows,
  x = 0,
  y = 0,
  colors = COLORS,
}: {
  rows: string[];
  x?: number;
  y?: number;
  colors?: Record<string, string>;
}) {
  return rows.flatMap((row, line) =>
    [...row.matchAll(/([A-Z])\1*/g)].map((run) => (
      <rect
        key={`${line}-${run.index}`}
        x={x + run.index}
        y={y + line}
        width={run[0].length}
        height={1}
        fill={colors[run[1] ?? ""]}
      />
    )),
  );
}
