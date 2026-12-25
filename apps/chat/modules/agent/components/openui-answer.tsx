"use client";

import { Renderer, type ActionEvent } from "@openuidev/react-lang";
import type { ReactNode } from "react";

import { library } from "../lib/openui-library";
import { followUp, valid } from "../lib/openui-program";

/** Renders a finished Chat OpenUI document, or the text fallback when it is not valid. */
export function OpenUIAnswer({
  document,
  fallback,
  onFollowUp,
}: {
  document: string;
  fallback: ReactNode;
  onFollowUp?: (task: string) => void | Promise<void>;
}) {
  if (!valid(document)) return fallback;
  return (
    <Renderer
      library={library}
      response={document}
      onAction={(event: ActionEvent) => {
        if (!onFollowUp || event.type !== "continue_conversation") return;
        const message =
          (typeof event.params.message === "string" && event.params.message) ||
          event.humanFriendlyMessage;
        void Promise.resolve(
          onFollowUp(followUp(message, event.formState, event.formName)),
        ).catch(() => undefined);
      }}
    />
  );
}
