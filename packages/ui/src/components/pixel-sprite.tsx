export const PIXEL_COLORS: Record<string, string> = {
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

/** Draws pixel art as one path per color. One character is one pixel; a dot is empty. */
export function PixelSprite({
  rows,
  x = 0,
  y = 0,
  colors = PIXEL_COLORS,
}: {
  rows: readonly string[];
  x?: number;
  y?: number;
  colors?: Record<string, string>;
}) {
  const paths = new Map<string, string>();
  rows.forEach((row, line) => {
    for (const run of row.matchAll(/([A-Z])\1*/g)) {
      const color = run[0].charAt(0);
      const width = run[0].length;
      const segment = `M${x + run.index} ${y + line}h${width}v1h-${width}z`;
      paths.set(color, (paths.get(color) ?? "") + segment);
    }
  });
  return [...paths].map(([color, d]) => (
    <path key={color} fill={colors[color]} d={d} />
  ));
}
