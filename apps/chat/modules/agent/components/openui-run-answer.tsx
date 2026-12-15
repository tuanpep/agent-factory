"use client";

import type { Presentation } from "@xone/contracts/presentation";
import { Weather } from "@xone/contracts/weather";
import dynamic from "next/dynamic";
import { createContext, useContext, type ReactNode } from "react";

import { AgentAnswer } from "./agent-answer";

const TextFallback = createContext<ReactNode>(null);

function LoadingAnswer() {
  return useContext(TextFallback);
}

const WeatherAnswer = dynamic(
  async () => {
    // Set before the browser entry evaluates; the bundled inspector is not part of Chat.
    Reflect.set(globalThis, Symbol.for("openui.devtools.autoMount"), true);
    return import("./openui-weather").then(
      (module) => module.OpenUIWeather,
      () => LoadingAnswer,
    );
  },
  { ssr: false, loading: LoadingAnswer },
);

export function OpenUIRunAnswer({
  text,
  streaming,
  presentation,
}: {
  text: string;
  streaming: boolean;
  presentation?: Presentation.Info;
}) {
  const fallback =
    text || streaming ? (
      <AgentAnswer answer={text} streaming={streaming} />
    ) : null;
  if (
    streaming ||
    presentation?.format !== Weather.FORMAT ||
    presentation.library !== Weather.LIBRARY ||
    presentation.version !== Weather.VERSION
  )
    return fallback;

  return (
    <TextFallback.Provider value={fallback}>
      <WeatherAnswer document={presentation.document} fallback={fallback} />
    </TextFallback.Provider>
  );
}
