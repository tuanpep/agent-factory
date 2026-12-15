"use client";

import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useRef, useState } from "react";

import { advance, visibleEnd } from "./paced-text";

const FRAME_MS = 1000 / 60;

/**
 * Models send text in bursts. This reveals it word by word at a steady pace, and keeps `streaming` true until the
 * last word is out. Text that is there at mount, or that never streamed, shows at once.
 */
export function usePacedText(text: string, streaming: boolean) {
  const reducedMotion = useReducedMotion();
  const [shown, setShown] = useState({ text, end: text.length, restarts: 0 });
  if (shown.text !== text) {
    const grew = text.startsWith(shown.text);
    const start = grew ? shown.end : 0;
    setShown({
      text,
      end: streaming || (grew && start > 0) ? start : text.length,
      restarts: grew ? shown.restarts : shown.restarts + 1,
    });
  }

  const latest = useRef({ text, streaming, end: shown.end });
  useEffect(() => {
    latest.current = { text, streaming, end: shown.end };
  }, [text, streaming, shown.end]);

  const behind = !reducedMotion && shown.end < text.length;
  useEffect(() => {
    if (!behind) return;
    let position = latest.current.end;
    let previous: number | undefined;
    let frame = requestAnimationFrame(reveal);
    return () => cancelAnimationFrame(frame);

    function reveal(now: number) {
      const { text, streaming, end } = latest.current;
      position = advance(
        position,
        text.length,
        previous === undefined ? FRAME_MS : now - previous,
        streaming,
      );
      previous = now;
      const next = visibleEnd(text, position, streaming);
      if (next > end)
        setShown((current) =>
          current.text === text ? { ...current, end: next } : current,
        );
      frame = requestAnimationFrame(reveal);
    }
  }, [behind, shown.restarts]);

  return behind
    ? { text: text.slice(0, shown.end), streaming: true }
    : { text, streaming };
}
