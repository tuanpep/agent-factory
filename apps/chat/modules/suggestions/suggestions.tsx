"use client";

import { Anchor, Card, Stack, Switch, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useState } from "react";

import { client } from "../auth/client";
import {
  setSuggestionsOn,
  suggestions,
  suggestionsOn,
  type Suggestion,
} from "./lib";

/** What the home page points out to a person who asked for it. Reads only, and every entry is a way to look. */
export function Suggestions({ onOpenMemory }: { onOpenMemory: () => void }) {
  const t = useTranslations("Suggestions");
  const [items, setItems] = useState<Suggestion[]>([]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const me = await client.auth.me();
      if (!suggestionsOn(me.id)) return;
      const [inbox, memories] = await Promise.all([
        client.inbox.list({ limit: 100 }),
        client.memory.list(),
      ]);
      if (live) setItems(suggestions(inbox.items, memories, Date.now()));
    })().catch(() => {
      // A page without suggestions is the page as it always was.
    });
    return () => {
      live = false;
    };
  }, []);

  if (items.length === 0) return null;
  return (
    <Card
      withBorder
      padding="sm"
      mb="sm"
      component="aside"
      aria-label={t("title")}
    >
      <Stack gap={4}>
        <Text size="sm" fw={600}>
          {t("title")}
        </Text>
        {items.map(({ kind, count }) =>
          kind === "memory" ? (
            <Anchor
              key={kind}
              component="button"
              type="button"
              size="sm"
              ta="left"
              onClick={onOpenMemory}
            >
              {t(kind, { count })}
            </Anchor>
          ) : (
            <Anchor key={kind} component={Link} href="/inbox" size="sm">
              {t(kind, { count })}
            </Anchor>
          ),
        )}
      </Stack>
    </Card>
  );
}

export function SuggestionsSetting() {
  const t = useTranslations("Suggestions");
  const [choice, setChoice] = useState<{ userID: string; on: boolean }>();

  useEffect(() => {
    let live = true;
    client.auth.me().then(
      (me) => {
        if (live) setChoice({ userID: me.id, on: suggestionsOn(me.id) });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <Switch
      label={t("setting")}
      description={t("settingHint")}
      checked={choice?.on ?? false}
      disabled={!choice}
      onChange={(event) => {
        if (!choice) return;
        const on = event.currentTarget.checked;
        setSuggestionsOn(choice.userID, on);
        setChoice({ ...choice, on });
      }}
    />
  );
}
