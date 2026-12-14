"use client";

import { useLocale } from "next-intl";
import { useState, useTransition } from "react";

import { setLocale } from "./actions";

/** Switches the cookie locale and reports a failed save. */
export function useSetLocale() {
  const locale = useLocale();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  const change = (nextLocale: string) => {
    setFailed(false);
    startTransition(async () => {
      try {
        await setLocale(nextLocale);
      } catch {
        setFailed(true);
      }
    });
  };

  return { locale, pending, failed, change };
}
