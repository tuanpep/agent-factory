"use client";

import { useMemo } from "react";

import { encodeQr } from "../_lib/qr";

const QUIET_ZONE = 4;

/** Renders a value as a scannable SVG QR code without sending it off the browser. */
export function QrCode({
  value,
  label,
  size = 200,
}: {
  value: string;
  label: string;
  size?: number;
}) {
  const matrix = useMemo(() => encodeQr(value), [value]);
  const dimension = matrix.size + QUIET_ZONE * 2;
  const path = useMemo(() => {
    let data = "";
    matrix.modules.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) {
          data += `M${x + QUIET_ZONE},${y + QUIET_ZONE}h1v1h-1z`;
        }
      });
    });
    return data;
  }, [matrix]);

  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${dimension} ${dimension}`}
      shapeRendering="crispEdges"
    >
      <rect width={dimension} height={dimension} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
