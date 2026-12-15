"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import { densityCookie, isDensity, isMotion, motionCookie } from "./config";

async function saveCookie(name: string, value: string) {
  const store = await cookies();
  store.set(name, value, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  });
  revalidatePath("/", "layout");
}

export async function setDensity(density: string) {
  if (!isDensity(density)) {
    throw new Error("Unsupported density");
  }
  await saveCookie(densityCookie, density);
}

export async function setMotion(motion: string) {
  if (!isMotion(motion)) {
    throw new Error("Unsupported motion setting");
  }
  await saveCookie(motionCookie, motion);
}
