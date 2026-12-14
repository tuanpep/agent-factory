import { densities, type Density } from "@/lib/theme/antd-tokens";

export { densities, type Density };

/** `system` follows the OS setting; `reduce` turns motion off everywhere. */
export const motions = ["system", "reduce"] as const;
export type Motion = (typeof motions)[number];

export const densityCookie = "DX_DENSITY";
export const motionCookie = "DX_MOTION";

export const defaultDensity: Density = "compact";
export const defaultMotion: Motion = "system";

export type Appearance = { density: Density; motion: Motion };

export function isDensity(value: unknown): value is Density {
  return typeof value === "string" && densities.includes(value as Density);
}

export function isMotion(value: unknown): value is Motion {
  return typeof value === "string" && motions.includes(value as Motion);
}

export function resolveAppearance(values: {
  density?: unknown;
  motion?: unknown;
}): Appearance {
  return {
    density: isDensity(values.density) ? values.density : defaultDensity,
    motion: isMotion(values.motion) ? values.motion : defaultMotion,
  };
}
