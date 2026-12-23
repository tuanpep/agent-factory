"use client";

import { Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

/** How a request stands once the server has closed it, as its stored wait says. */
export type RunSettled = {
  status: "pending" | "resolved" | "denied" | "expired" | "cancelled";
  decision?: { action?: string };
};

const ACTIONS = ["once", "always", "reject", "answer", "connected", "rejected"];

/**
 * The stored decision of a prompt that is still on screen: read once when it appears (`load`), and again from a reply
 * that was refused or lost (`accept`), so stale controls never stay.
 */
export function useSettled(load?: () => Promise<RunSettled | undefined>) {
  const [settled, setSettled] = useState<RunSettled>();
  const accept = (value: unknown) => {
    const found = value as RunSettled | undefined;
    if (!found?.status || found.status === "pending") return false;
    setSettled(found);
    return true;
  };
  useEffect(() => {
    let current = true;
    void Promise.resolve()
      .then(() => load?.())
      .then(
        (found) => {
          if (current) accept(found);
        },
        // Unread, the prompt stays as it was and a reply still reads it.
        () => undefined,
      );
    return () => {
      current = false;
    };
    // Each request has its own prompt, keyed by its ID, so this is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [settled, accept] as const;
}

/** Takes the place of the controls of a request that is already closed. */
export function RunSettledNotice({ settled }: { settled: RunSettled }) {
  const t = useTranslations("RunOutcome.settled");
  const action = settled.decision?.action;
  return (
    <Text size="sm" role="status">
      {t("title")}{" "}
      {action && ACTIONS.includes(action)
        ? t(`action.${action}`)
        : t(`status.${settled.status}`)}
    </Text>
  );
}
