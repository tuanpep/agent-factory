"use client";

import {
  Alert,
  Button,
  Group,
  MultiSelect,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Knowledge } from "@xone/contracts/knowledge";
import { RunSources } from "@xone/ui/components/run-sources";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ListPage } from "@/app/_components/list-page";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { useAction, useLoad } from "@/app/_lib/use-request";

import { IndexStatus } from "./index-status";

/** Choose bases, search them the way a run would, and see what their indexes can rank. */
export function KnowledgePage() {
  const t = useTranslations("Knowledge");
  const load = useCallback(() => client.knowledge.list(), []);
  const bases = useLoad(load);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<Knowledge.Preview>();
  const search = useAction();
  const chosen = bases.data?.filter(
    (base) => !selected.length || selected.includes(base.id),
  );

  return (
    <ListPage
      title={t("title")}
      description={t("description")}
      loading={!bases.data}
      error={bases.error}
      onRetry={bases.reload}
      empty={bases.data?.length === 0 ? { title: t("noBases") } : undefined}
    >
      <Stack gap="lg">
        <Stack
          component="form"
          gap="sm"
          onSubmit={(event) => {
            event.preventDefault();
            void search
              .run(() =>
                client.knowledge.preview({
                  q: query,
                  knowledgeBaseIDs: selected.length ? selected : undefined,
                }),
              )
              .then((found) => setPreview(found?.value));
          }}
        >
          <MultiSelect
            label={t("bases")}
            placeholder={selected.length ? undefined : t("allBases")}
            data={bases.data?.map((base) => ({
              value: base.id,
              label: base.name,
            }))}
            value={selected}
            onChange={(value) => {
              setSelected(value);
              setPreview(undefined);
            }}
            clearable
          />
          <Group align="end">
            <TextInput
              label={t("query")}
              flex={1}
              maxLength={500}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <Button
              type="submit"
              loading={search.pending}
              disabled={!query.trim()}
            >
              {t("preview")}
            </Button>
          </Group>
        </Stack>
        {search.error && <Alert color="red">{search.error}</Alert>}
        {preview && <Results preview={preview} />}
        <Stack component="section" gap="sm" aria-label={t("index")}>
          <Text fw={600}>{t("index")}</Text>
          {chosen?.map((base) => (
            <IndexStatus key={base.id} id={base.id} name={base.name} />
          ))}
        </Stack>
      </Stack>
    </ListPage>
  );
}

/** A base that could not be searched is told apart from a search that found nothing. */
function Results({ preview }: { preview: Knowledge.Preview }) {
  const t = useTranslations("Knowledge");
  const missed = preview.sources.filter(
    (source) => source.status === "unavailable",
  );
  return (
    <Stack gap="sm">
      {missed.length > 0 && (
        <Alert color="yellow">
          {t("unavailable", {
            names: missed
              .map((source) => source.name ?? t("unnamed"))
              .join(", "),
          })}
        </Alert>
      )}
      {!preview.hits.length && missed.length < preview.sources.length && (
        <Text c="dimmed">{t("noResults")}</Text>
      )}
      <RunSources
        citations={preview.hits}
        onDownload={async (hit) =>
          downloadBlob(
            await client.knowledge.download(
              hit.knowledgeBaseID,
              hit.documentID,
            ),
            hit.documentName,
          )
        }
      />
    </Stack>
  );
}
