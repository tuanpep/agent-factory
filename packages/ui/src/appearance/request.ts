import { cookies } from "next/headers";

import { densityCookie, motionCookie, resolveAppearance } from "./config";

/** Appearance saved in cookies, so the server renders the right sizes. */
export async function getAppearance() {
  const store = await cookies();
  return resolveAppearance({
    density: store.get(densityCookie)?.value,
    motion: store.get(motionCookie)?.value,
  });
}
